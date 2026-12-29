import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { invoices, members, paymentAllocations, payments, users } from '@/db/schema';
import { getDb, type DbExecutor, type Transaction } from '@/lib/db';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { emitPaymentReceipt } from '@/modules/notifications/events';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { planPaymentAllocations } from './calculations';
import { allocateDocumentNumber } from './documents';
import {
  applyCreditToInvoice,
  canReadAllBilling,
  listOpenInvoicesForMember,
  recalculateInvoice,
  todayIn,
  type InvoiceView,
} from './invoices';
import { lockMemberFinance, resolveOwnScopeMemberIds } from './shared';
import {
  listPaymentsQuerySchema,
  recordPaymentSchema,
  voidPaymentSchema,
  type ListPaymentsQuery,
  type RecordPaymentInput,
  type VoidPaymentInput,
} from './validation';

export type Payment = typeof payments.$inferSelect;
export type PaymentAllocation = typeof paymentAllocations.$inferSelect;

const PAYMENT_NOT_FOUND = 'No se encontró el pago solicitado.';

export interface PaymentAllocationView {
  invoiceId: string;
  invoiceNumber: string;
  amountCents: number;
}

export interface PaymentView {
  payment: Payment;
  member: {
    id: string;
    firstName: string;
    lastName: string;
    fullName: string;
    email: string | null;
    documentNumber: string | null;
  };
  invoiceNumber: string | null;
  allocations: PaymentAllocationView[];
  /** Unallocated part of a confirmed payment (account credit). */
  creditCents: number;
  receivedByName: string | null;
  confirmedByName: string | null;
}

export interface PaymentListItem extends Payment {
  memberName: string;
  invoiceNumber: string | null;
  allocatedCents: number;
  /** Unallocated part of a confirmed payment (account credit). */
  creditCents: number;
}

export interface PaymentListResult {
  items: PaymentListItem[];
  total: number;
  page: number;
  pageSize: number;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** Sum of confirmed, non-void payments not yet allocated to any invoice. */
export async function getMemberCreditCents(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<number> {
  const rows = await executor.execute(sql`
    select coalesce(sum(p.amount_cents - coalesce(a.allocated, 0)), 0) as credit
    from payments p
    left join (
      select payment_id, sum(amount_cents) as allocated
      from payment_allocations
      where organization_id = ${organizationId}
      group by payment_id
    ) a on a.payment_id = p.id
    where p.organization_id = ${organizationId}
      and p.member_id = ${memberId}
      and p.status = 'confirmed'
  `);
  const row = (rows.rows as Array<{ credit: string | number }>)[0];
  return Number(row?.credit ?? 0);
}

/** Outstanding invoice balance (issued/partial/overdue) and available credit for a member. */
export async function getMemberAccountSummary(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<{ outstandingCents: number; creditCents: number; balanceCents: number }> {
  const [row] = await executor
    .select({
      value: sql<string>`coalesce(sum(case when ${invoices.status} in ('issued','partially_paid','overdue') then ${invoices.balanceCents} else 0 end), 0)`,
    })
    .from(invoices)
    .where(and(eq(invoices.organizationId, organizationId), eq(invoices.memberId, memberId)));
  const outstandingCents = Number(row?.value ?? 0);
  const creditCents = await getMemberCreditCents(executor, organizationId, memberId);
  return { outstandingCents, creditCents, balanceCents: outstandingCents - creditCents };
}

interface AllocateInput {
  organizationId: string;
  payment: Payment;
  preferredInvoiceId: string | null;
  today: string;
}

/**
 * Apply a confirmed payment to invoices: the chosen invoice first (excess kept
 * as account credit) or, without a chosen invoice, the member's oldest open
 * invoices by due date. Returns the allocations created and the credit left.
 */
export async function allocatePaymentToInvoices(
  tx: Transaction,
  input: AllocateInput,
): Promise<{
  allocations: Array<{ invoiceId: string; amountCents: number }>;
  creditCents: number;
}> {
  const { organizationId, payment, preferredInvoiceId, today } = input;
  const openInvoices = preferredInvoiceId
    ? (
        await tx
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.organizationId, organizationId),
              eq(invoices.memberId, payment.memberId),
              eq(invoices.id, preferredInvoiceId),
            ),
          )
          .limit(1)
      ).filter((invoice) => invoice.status !== 'draft' && invoice.status !== 'void')
    : await listOpenInvoicesForMember(tx, organizationId, payment.memberId);

  const plan = planPaymentAllocations({
    amountCents: payment.amountCents,
    invoices: openInvoices.map((invoice) => ({
      id: invoice.id,
      balanceCents: invoice.balanceCents,
    })),
    preferredInvoiceId,
  });

  for (const allocation of plan.allocations) {
    await tx.insert(paymentAllocations).values({
      organizationId,
      paymentId: payment.id,
      invoiceId: allocation.invoiceId,
      amountCents: allocation.amountCents,
    });
    await recalculateInvoice(tx, {
      organizationId,
      invoiceId: allocation.invoiceId,
      today,
    });
  }

  return { allocations: plan.allocations, creditCents: plan.creditCents };
}

/** Record a cash payment (confirmed immediately) or a pending bank transfer. */
export async function recordPayment(
  ctx: BillingActor,
  input: RecordPaymentInput,
): Promise<PaymentView> {
  requireStaffPermission(ctx, 'payments:record');
  const parsed = parseInput(recordPaymentSchema, input);
  const today = todayIn(ctx);

  const paymentId = await getDb().transaction(async (tx) => {
    let invoice: typeof invoices.$inferSelect | null = null;
    if (parsed.invoiceId) {
      const [row] = await tx
        .select()
        .from(invoices)
        .where(
          and(eq(invoices.id, parsed.invoiceId), eq(invoices.organizationId, ctx.organizationId)),
        )
        .limit(1);
      if (!row) {
        throw new ValidationError('La factura seleccionada no existe.', [
          { path: 'invoiceId', message: 'La factura seleccionada no existe.' },
        ]);
      }
      if (row.status === 'void') {
        throw new ConflictError('No se pueden registrar pagos en una factura anulada.');
      }
      if (row.status === 'draft') {
        throw new ConflictError('No se pueden registrar pagos en una factura en borrador.');
      }
      if (parsed.memberId && parsed.memberId !== row.memberId) {
        throw new ValidationError('La factura no pertenece al miembro seleccionado.', [
          { path: 'invoiceId', message: 'La factura no pertenece al miembro seleccionado.' },
        ]);
      }
      invoice = row;
    }
    const memberId = parsed.memberId ?? invoice?.memberId;
    if (!memberId) {
      throw new ValidationError('Selecciona un miembro o una factura.', [
        { path: 'memberId', message: 'Selecciona un miembro o una factura.' },
      ]);
    }
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    if (!member) {
      throw new ValidationError('El miembro seleccionado no existe.', [
        { path: 'memberId', message: 'El miembro seleccionado no existe.' },
      ]);
    }

    await lockMemberFinance(tx, memberId);

    const isCash = parsed.method === 'cash';
    const now = new Date();
    const receiptNumber = isCash
      ? (await allocateDocumentNumber(tx, ctx.organizationId, 'receipt')).number
      : null;

    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId: ctx.organizationId,
        memberId,
        invoiceId: invoice?.id ?? null,
        method: parsed.method,
        status: isCash ? 'confirmed' : 'pending',
        amountCents: parsed.amountCents,
        currency: ctx.settings.currency || 'COP',
        reference: parsed.reference,
        notes: parsed.notes,
        receiptNumber,
        receivedByUserId: ctx.user.id,
        confirmedByUserId: isCash ? ctx.user.id : null,
        paidAt: isCash ? now : null,
      })
      .returning();
    if (!payment) throw new Error('No se pudo registrar el pago.');

    let allocations: Array<{ invoiceId: string; amountCents: number }> = [];
    let creditCents = 0;
    if (isCash) {
      const allocated = await allocatePaymentToInvoices(tx, {
        organizationId: ctx.organizationId,
        payment,
        preferredInvoiceId: invoice?.id ?? null,
        today,
      });
      allocations = allocated.allocations;
      creditCents = allocated.creditCents;

      const [paidMember] = await tx
        .select({ firstName: members.firstName, lastName: members.lastName })
        .from(members)
        .where(
          and(eq(members.id, payment.memberId), eq(members.organizationId, ctx.organizationId)),
        )
        .limit(1);
      await emitPaymentReceipt(tx, ctx, {
        memberId: payment.memberId,
        memberName: `${paidMember?.firstName ?? ''} ${paidMember?.lastName ?? ''}`.trim(),
        paymentId: payment.id,
        receiptNumber: payment.receiptNumber,
        amountCents: payment.amountCents,
        method: payment.method,
      });
    }

    await logAudit(
      ctx,
      'payment.record',
      { type: 'payment', id: payment.id },
      {
        method: payment.method,
        status: payment.status,
        amountCents: payment.amountCents,
        memberId: payment.memberId,
        invoiceId: payment.invoiceId,
        receiptNumber: payment.receiptNumber,
        allocations,
        creditCents,
        reference: payment.reference,
      },
      tx,
    );
    return payment.id;
  });

  return getPayment(ctx, paymentId);
}

/** Confirm a pending bank transfer: assigns the receipt number and allocates it. */
export async function confirmPayment(ctx: BillingActor, paymentId: string): Promise<PaymentView> {
  requireStaffPermission(ctx, 'payments:reconcile');
  if (!isUuid(paymentId)) throw new NotFoundError(PAYMENT_NOT_FOUND);
  const today = todayIn(ctx);

  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.organizationId, ctx.organizationId)))
      .limit(1);
    if (!existing) throw new NotFoundError(PAYMENT_NOT_FOUND);
    if (existing.status !== 'pending') {
      throw new ConflictError('Solo los pagos pendientes se pueden confirmar.');
    }

    await lockMemberFinance(tx, existing.memberId);
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!payment) throw new NotFoundError(PAYMENT_NOT_FOUND);
    if (payment.status !== 'pending') {
      throw new ConflictError('Solo los pagos pendientes se pueden confirmar.');
    }

    const receiptNumber = (await allocateDocumentNumber(tx, ctx.organizationId, 'receipt')).number;
    const [confirmed] = await tx
      .update(payments)
      .set({
        status: 'confirmed',
        confirmedByUserId: ctx.user.id,
        paidAt: new Date(),
        receiptNumber,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.organizationId, ctx.organizationId)))
      .returning();
    if (!confirmed) throw new NotFoundError(PAYMENT_NOT_FOUND);

    const allocated = await allocatePaymentToInvoices(tx, {
      organizationId: ctx.organizationId,
      payment: confirmed,
      preferredInvoiceId: confirmed.invoiceId,
      today,
    });

    const [confirmedMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(
        and(eq(members.id, confirmed.memberId), eq(members.organizationId, ctx.organizationId)),
      )
      .limit(1);
    await emitPaymentReceipt(tx, ctx, {
      memberId: confirmed.memberId,
      memberName: `${confirmedMember?.firstName ?? ''} ${confirmedMember?.lastName ?? ''}`.trim(),
      paymentId: confirmed.id,
      receiptNumber: confirmed.receiptNumber,
      amountCents: confirmed.amountCents,
      method: confirmed.method,
    });

    await logAudit(
      ctx,
      'payment.confirm',
      { type: 'payment', id: confirmed.id },
      {
        before: { status: 'pending' },
        after: { status: 'confirmed', receiptNumber: confirmed.receiptNumber },
        amountCents: confirmed.amountCents,
        allocations: allocated.allocations,
        creditCents: allocated.creditCents,
      },
      tx,
    );
  });

  return getPayment(ctx, paymentId);
}

/**
 * Void a pending or confirmed payment. Confirmed voids require a reason,
 * remove their allocations (recalculating affected invoices), keep the
 * receipt number on the voided record for traceability and are audited.
 */
export async function voidPayment(
  ctx: BillingActor,
  paymentId: string,
  input: VoidPaymentInput,
): Promise<PaymentView> {
  requireStaffPermission(ctx, 'payments:reconcile');
  const parsed = parseInput(voidPaymentSchema, input);
  if (!isUuid(paymentId)) throw new NotFoundError(PAYMENT_NOT_FOUND);
  const today = todayIn(ctx);

  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.organizationId, ctx.organizationId)))
      .limit(1);
    if (!existing) throw new NotFoundError(PAYMENT_NOT_FOUND);
    if (existing.status === 'void') throw new ConflictError('El pago ya está anulado.');
    if (existing.status === 'failed') {
      throw new ConflictError('Un pago fallido no se puede anular.');
    }
    if (existing.status === 'confirmed' && !parsed.reason) {
      throw new ValidationError('Ingresa la razón de la anulación del pago.', [
        { path: 'reason', message: 'Ingresa la razón de la anulación del pago.' },
      ]);
    }

    await lockMemberFinance(tx, existing.memberId);
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!payment) throw new NotFoundError(PAYMENT_NOT_FOUND);
    if (payment.status === 'void') throw new ConflictError('El pago ya está anulado.');

    const removed = await tx
      .delete(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, ctx.organizationId),
          eq(paymentAllocations.paymentId, payment.id),
        ),
      )
      .returning();
    const touchedInvoices = [...new Set(removed.map((row) => row.invoiceId))];
    for (const invoiceId of touchedInvoices) {
      await recalculateInvoice(tx, { organizationId: ctx.organizationId, invoiceId, today });
    }

    const [row] = await tx
      .update(payments)
      .set({
        status: 'void',
        voidReason: parsed.reason ?? 'Anulado',
        voidedAt: new Date(),
        voidedByUserId: ctx.user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError(PAYMENT_NOT_FOUND);

    await logAudit(
      ctx,
      'payment.void',
      { type: 'payment', id: row.id },
      {
        before: { status: payment.status, amountCents: payment.amountCents },
        after: { status: row.status, receiptNumber: row.receiptNumber },
        reason: parsed.reason ?? 'Anulado',
        removedAllocations: removed.map((allocation) => ({
          invoiceId: allocation.invoiceId,
          amountCents: allocation.amountCents,
        })),
      },
      tx,
    );
  });

  return getPayment(ctx, paymentId);
}

/** Load a payment with member, allocations and user names, enforcing tenant + scope. */
export async function getPayment(
  ctx: BillingActor,
  paymentId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentView> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  if (!isUuid(paymentId)) throw new NotFoundError(PAYMENT_NOT_FOUND);
  const receivedBy = alias(users, 'received_by_user');
  const confirmedBy = alias(users, 'confirmed_by_user');

  const [row] = await executor
    .select({
      payment: payments,
      member: members,
      invoiceNumber: invoices.number,
      receivedByName: receivedBy.name,
      confirmedByName: confirmedBy.name,
    })
    .from(payments)
    .innerJoin(
      members,
      and(eq(members.id, payments.memberId), eq(members.organizationId, payments.organizationId)),
    )
    .leftJoin(
      invoices,
      and(
        eq(invoices.id, payments.invoiceId),
        eq(invoices.organizationId, payments.organizationId),
      ),
    )
    .leftJoin(receivedBy, eq(receivedBy.id, payments.receivedByUserId))
    .leftJoin(confirmedBy, eq(confirmedBy.id, payments.confirmedByUserId))
    .where(and(eq(payments.id, paymentId), eq(payments.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(PAYMENT_NOT_FOUND);

  if (!canReadAllBilling(ctx)) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(row.payment.memberId)) throw new NotFoundError(PAYMENT_NOT_FOUND);
  }

  const allocationRows = await executor
    .select({
      invoiceId: paymentAllocations.invoiceId,
      invoiceNumber: invoices.number,
      amountCents: paymentAllocations.amountCents,
    })
    .from(paymentAllocations)
    .innerJoin(
      invoices,
      and(
        eq(invoices.id, paymentAllocations.invoiceId),
        eq(invoices.organizationId, paymentAllocations.organizationId),
      ),
    )
    .where(
      and(
        eq(paymentAllocations.organizationId, ctx.organizationId),
        eq(paymentAllocations.paymentId, row.payment.id),
      ),
    )
    .orderBy(asc(invoices.dueDate), asc(invoices.number));

  const allocated = allocationRows.reduce((total, allocation) => total + allocation.amountCents, 0);
  const creditCents =
    row.payment.status === 'confirmed' ? Math.max(0, row.payment.amountCents - allocated) : 0;

  return {
    payment: row.payment,
    member: {
      id: row.member.id,
      firstName: row.member.firstName,
      lastName: row.member.lastName,
      fullName: `${row.member.firstName} ${row.member.lastName}`.trim(),
      email: row.member.email,
      documentNumber: row.member.documentNumber,
    },
    invoiceNumber: row.invoiceNumber ?? null,
    allocations: allocationRows,
    creditCents,
    receivedByName: row.receivedByName ?? null,
    confirmedByName: row.confirmedByName ?? null,
  };
}

/**
 * List payments visible to the actor. Staff with club-wide scope see every
 * payment; members see payments for themselves and linked juniors.
 */
export async function listPayments(
  ctx: BillingActor,
  query: Partial<ListPaymentsQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<PaymentListResult> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  const parsed = parseInput(listPaymentsQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));

  const clubWide = canReadAllBilling(ctx);
  const scope = clubWide ? null : await resolveOwnScopeMemberIds(ctx, executor);
  const conditions = [eq(payments.organizationId, ctx.organizationId)];
  if (scope !== null) {
    if (scope.length === 0) return { items: [], total: 0, page, pageSize };
    conditions.push(inArray(payments.memberId, scope));
  }
  if (parsed.memberId) {
    if (scope !== null && !scope.includes(parsed.memberId)) {
      return { items: [], total: 0, page, pageSize };
    }
    conditions.push(eq(payments.memberId, parsed.memberId));
  }
  if (parsed.status) conditions.push(eq(payments.status, parsed.status));
  if (parsed.method) conditions.push(eq(payments.method, parsed.method));
  if (parsed.invoiceId) {
    conditions.push(
      or(
        eq(payments.invoiceId, parsed.invoiceId),
        sql`exists (select 1 from ${paymentAllocations} pa where pa.payment_id = ${payments.id} and pa.invoice_id = ${parsed.invoiceId})`,
      )!,
    );
  }
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    const fullName = sql`${members.firstName} || ' ' || ${members.lastName}`;
    conditions.push(
      or(
        ilike(payments.receiptNumber, term),
        ilike(payments.reference, term),
        ilike(payments.gatewayTransactionId, term),
        ilike(members.firstName, term),
        ilike(members.lastName, term),
        ilike(fullName, term),
      )!,
    );
  }
  const where = and(...conditions);

  const [totalRow] = await executor
    .select({ value: count() })
    .from(payments)
    .innerJoin(
      members,
      and(eq(members.id, payments.memberId), eq(members.organizationId, payments.organizationId)),
    )
    .where(where);
  const rows = await executor
    .select({
      payment: payments,
      firstName: members.firstName,
      lastName: members.lastName,
      invoiceNumber: invoices.number,
    })
    .from(payments)
    .innerJoin(
      members,
      and(eq(members.id, payments.memberId), eq(members.organizationId, payments.organizationId)),
    )
    .leftJoin(
      invoices,
      and(
        eq(invoices.id, payments.invoiceId),
        eq(invoices.organizationId, payments.organizationId),
      ),
    )
    .where(where)
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const allocatedByPayment = new Map<string, number>();
  if (rows.length > 0) {
    const allocationRows = await executor
      .select({
        paymentId: paymentAllocations.paymentId,
        allocatedCents: sql<string>`sum(${paymentAllocations.amountCents})`,
      })
      .from(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, ctx.organizationId),
          inArray(
            paymentAllocations.paymentId,
            rows.map((row) => row.payment.id),
          ),
        ),
      )
      .groupBy(paymentAllocations.paymentId);
    for (const allocation of allocationRows) {
      allocatedByPayment.set(allocation.paymentId, Number(allocation.allocatedCents ?? 0));
    }
  }

  return {
    items: rows.map((row) => {
      const allocatedCents = allocatedByPayment.get(row.payment.id) ?? 0;
      return {
        ...row.payment,
        memberName: `${row.firstName} ${row.lastName}`.trim(),
        invoiceNumber: row.invoiceNumber ?? null,
        allocatedCents,
        creditCents:
          row.payment.status === 'confirmed'
            ? Math.max(0, row.payment.amountCents - allocatedCents)
            : 0,
      };
    }),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/** Every payment of one member (member tab, portal and statements). */
export async function listMemberPayments(
  ctx: BillingActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<Payment[]> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  if (!isUuid(memberId)) throw new ForbiddenError();
  if (!canReadAllBilling(ctx)) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(memberId)) throw new NotFoundError(PAYMENT_NOT_FOUND);
  }
  return executor
    .select()
    .from(payments)
    .where(and(eq(payments.organizationId, ctx.organizationId), eq(payments.memberId, memberId)))
    .orderBy(desc(payments.createdAt), desc(payments.id));
}

/** Re-export for pages that show an invoice with its payment state. */
export type { InvoiceView };

/** Internal helper used by the statement to get allocations for a set of invoices. */
export async function listAllocationsForInvoices(
  executor: DbExecutor,
  organizationId: string,
  invoiceIds: string[],
): Promise<PaymentAllocation[]> {
  if (invoiceIds.length === 0) return [];
  const rows = await executor
    .select()
    .from(paymentAllocations)
    .where(
      and(
        eq(paymentAllocations.organizationId, organizationId),
        inArray(paymentAllocations.invoiceId, invoiceIds),
      ),
    );
  return rows;
}

/** Available credit applied when an invoice is issued (exported for tests). */
export { applyCreditToInvoice };
