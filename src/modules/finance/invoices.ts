import { and, asc, count, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import {
  charges,
  invoiceLines,
  invoices,
  members,
  paymentAllocations,
  payments,
} from '@/db/schema';
import { getDb, type DbExecutor, type Transaction } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { emitInvoiceIssued } from '@/modules/notifications/events';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import {
  calculateInvoiceBalance,
  calculateInvoiceTotals,
  deriveInvoiceStatus,
} from './calculations';
import { lockMemberFinance, resolveOwnScopeMemberIds } from './shared';
import { allocateDocumentNumber } from './documents';
import {
  createInvoiceSchema,
  listInvoicesQuerySchema,
  voidInvoiceSchema,
  type ChargeType,
  type CreateInvoiceInput,
  type ListInvoicesQuery,
  type PaymentMethod,
  type PaymentStatus,
  type VoidInvoiceInput,
} from './validation';

export type Invoice = typeof invoices.$inferSelect;
export type InvoiceLine = typeof invoiceLines.$inferSelect;

export const DEFAULT_INVOICE_DUE_DAYS = 15;
const NOT_FOUND_MESSAGE = 'No se encontró la factura solicitada.';

export function todayIn(ctx: Pick<BillingActor, 'settings'>): string {
  return getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
}

export interface InvoicePaymentSummary {
  id: string;
  receiptNumber: string | null;
  method: PaymentMethod;
  status: PaymentStatus;
  amountCents: number;
  allocatedCents: number;
  paidAt: Date | null;
  reference: string | null;
  createdAt: Date;
}

export interface InvoiceView extends Invoice {
  member: {
    id: string;
    firstName: string;
    lastName: string;
    fullName: string;
    email: string | null;
    documentNumber: string | null;
  };
  lines: InvoiceLine[];
  payments: InvoicePaymentSummary[];
  amountPaidCents: number;
}

export interface InvoiceListItem extends Invoice {
  memberName: string;
}

export interface InvoiceListResult {
  items: InvoiceListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Member ids visible to the actor on billing reads (club-wide staff or own scope). */
async function billingScopeMemberIds(
  ctx: BillingActor,
  executor: DbExecutor,
  clubWide: boolean,
): Promise<string[] | null> {
  if (clubWide) return null;
  return resolveOwnScopeMemberIds(ctx, executor);
}

export function canReadAllBilling(ctx: BillingActor): boolean {
  return (
    ctx.permissions.includes('members:view') &&
    ctx.roles.some((role) => ['admin', 'club_manager', 'front_desk', 'finance'].includes(role))
  );
}

/**
 * Recompute invoice totals and balance from its lines and confirmed payment
 * allocations, then derive the status (draft/void are preserved). Returns the
 * updated row.
 */
export async function recalculateInvoice(
  tx: Transaction,
  input: { organizationId: string; invoiceId: string; today: string },
): Promise<Invoice> {
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, input.invoiceId), eq(invoices.organizationId, input.organizationId)))
    .limit(1)
    .for('update');
  if (!invoice) throw new NotFoundError(NOT_FOUND_MESSAGE);

  const lines = await tx
    .select({
      quantity: invoiceLines.quantity,
      unitAmountCents: invoiceLines.unitAmountCents,
      discountCents: invoiceLines.discountCents,
    })
    .from(invoiceLines)
    .where(
      and(
        eq(invoiceLines.organizationId, input.organizationId),
        eq(invoiceLines.invoiceId, invoice.id),
      ),
    );
  const totals = calculateInvoiceTotals(lines);

  const [allocatedRow] = await tx
    .select({ value: sql<string>`coalesce(sum(${paymentAllocations.amountCents}), 0)` })
    .from(paymentAllocations)
    .where(
      and(
        eq(paymentAllocations.organizationId, input.organizationId),
        eq(paymentAllocations.invoiceId, invoice.id),
      ),
    );
  const balanceCents = calculateInvoiceBalance(totals.totalCents, Number(allocatedRow?.value ?? 0));
  const status = deriveInvoiceStatus({
    currentStatus: invoice.status,
    totalCents: totals.totalCents,
    balanceCents,
    dueDate: invoice.dueDate,
    today: input.today,
  });

  const [updated] = await tx
    .update(invoices)
    .set({
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      totalCents: totals.totalCents,
      balanceCents,
      status,
      updatedAt: new Date(),
    })
    .where(and(eq(invoices.id, invoice.id), eq(invoices.organizationId, input.organizationId)))
    .returning();
  if (!updated) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return updated;
}

/**
 * Spend the member's available account credit (confirmed payments not yet
 * allocated) on an issued invoice. Allocates from the oldest confirmed
 * payments first, never exceeds a payment's unallocated amount and stops when
 * the invoice is covered.
 */
export async function applyCreditToInvoice(
  tx: Transaction,
  input: { organizationId: string; memberId: string; invoiceId: string; today: string },
): Promise<number> {
  await lockMemberFinance(tx, input.memberId);
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, input.invoiceId), eq(invoices.organizationId, input.organizationId)))
    .limit(1)
    .for('update');
  if (!invoice || invoice.status === 'draft' || invoice.status === 'void') return 0;
  if (invoice.balanceCents <= 0) return 0;

  const paymentRows = await tx
    .select({ id: payments.id, amountCents: payments.amountCents })
    .from(payments)
    .where(
      and(
        eq(payments.organizationId, input.organizationId),
        eq(payments.memberId, input.memberId),
        eq(payments.status, 'confirmed'),
      ),
    )
    .orderBy(asc(payments.paidAt), asc(payments.createdAt), asc(payments.id));
  if (paymentRows.length === 0) return 0;

  const allocationRows = await tx
    .select({
      paymentId: paymentAllocations.paymentId,
      allocatedCents: sql<string>`sum(${paymentAllocations.amountCents})`,
    })
    .from(paymentAllocations)
    .where(
      and(
        eq(paymentAllocations.organizationId, input.organizationId),
        inArray(
          paymentAllocations.paymentId,
          paymentRows.map((payment) => payment.id),
        ),
      ),
    )
    .groupBy(paymentAllocations.paymentId);
  const allocatedByPayment = new Map(
    allocationRows.map((row) => [row.paymentId, Number(row.allocatedCents ?? 0)]),
  );

  let remaining = invoice.balanceCents;
  let applied = 0;
  for (const payment of paymentRows) {
    if (remaining <= 0) break;
    const available = payment.amountCents - (allocatedByPayment.get(payment.id) ?? 0);
    if (available <= 0) continue;
    const amount = Math.min(available, remaining);

    const inserted = await tx
      .insert(paymentAllocations)
      .values({
        organizationId: input.organizationId,
        paymentId: payment.id,
        invoiceId: invoice.id,
        amountCents: amount,
      })
      .onConflictDoNothing({
        target: [paymentAllocations.paymentId, paymentAllocations.invoiceId],
      })
      .returning({ id: paymentAllocations.id });
    if (inserted.length === 0) continue;

    remaining -= amount;
    applied += amount;
  }

  if (applied > 0) {
    await recalculateInvoice(tx, {
      organizationId: input.organizationId,
      invoiceId: invoice.id,
      today: input.today,
    });
  }
  return applied;
}

export interface BuildInvoiceLineInput {
  chargeId: string | null;
  description: string;
  quantity?: number;
  unitAmountCents: number;
  discountCents?: number;
  sourceType?: string | null;
  sourceId?: string | null;
}

/** Pure mapping from source rows to invoice line snapshots. */
export function buildInvoiceLines(rows: readonly BuildInvoiceLineInput[]) {
  return rows.map((row) => {
    const quantity = row.quantity ?? 1;
    const discountCents = row.discountCents ?? 0;
    return {
      chargeId: row.chargeId,
      description: row.description,
      quantity,
      unitAmountCents: row.unitAmountCents,
      discountCents,
      lineTotalCents: quantity * row.unitAmountCents - discountCents,
      sourceType: row.sourceType ?? null,
      sourceId: row.sourceId ?? null,
    };
  });
}

export interface CreateInvoiceRecordInput {
  organizationId: string;
  memberId: string;
  asDraft: boolean;
  issueDate: string;
  dueDate: string;
  today: string;
  lines: BuildInvoiceLineInput[];
  chargeIds: string[];
  createdByUserId: string | null;
  actor: BillingActor;
  auditAction: string;
  auditDiff?: Record<string, unknown>;
}

/**
 * Low-level invoice creation shared by manual invoicing and the billing run.
 * Allocates the sequential number, inserts the invoice + line snapshots, marks
 * source charges as `invoiced`, applies available account credit for issued
 * invoices and queues the `notification.invoice_issued` outbox job.
 */
export async function createInvoiceRecord(
  tx: Transaction,
  input: CreateInvoiceRecordInput,
): Promise<Invoice> {
  const lines = buildInvoiceLines(input.lines);
  if (lines.length === 0) {
    throw new ValidationError('La factura debe tener al menos una línea.', [
      { path: 'chargeIds', message: 'Selecciona al menos un cargo.' },
    ]);
  }
  const totals = calculateInvoiceTotals(lines);
  const { number } = await allocateDocumentNumber(tx, input.organizationId, 'invoice');

  const initialStatus = deriveInvoiceStatus({
    currentStatus: input.asDraft ? 'draft' : 'issued',
    totalCents: totals.totalCents,
    balanceCents: totals.totalCents,
    dueDate: input.dueDate,
    today: input.today,
  });

  const [inserted] = await tx
    .insert(invoices)
    .values({
      organizationId: input.organizationId,
      memberId: input.memberId,
      number,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      status: initialStatus,
      currency: 'COP',
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      totalCents: totals.totalCents,
      balanceCents: totals.totalCents,
      createdByUserId: input.createdByUserId,
    })
    .returning();
  if (!inserted) throw new Error('No se pudo crear la factura.');

  await tx.insert(invoiceLines).values(
    lines.map((line) => ({
      organizationId: input.organizationId,
      invoiceId: inserted.id,
      chargeId: line.chargeId,
      description: line.description,
      quantity: line.quantity,
      unitAmountCents: line.unitAmountCents,
      discountCents: line.discountCents,
      lineTotalCents: line.lineTotalCents,
      sourceType: line.sourceType,
      sourceId: line.sourceId,
    })),
  );

  if (input.chargeIds.length > 0) {
    await tx
      .update(charges)
      .set({ status: 'invoiced', updatedAt: new Date() })
      .where(
        and(
          eq(charges.organizationId, input.organizationId),
          inArray(charges.id, input.chargeIds),
          eq(charges.status, 'open'),
        ),
      );
  }

  let invoice = inserted;
  if (!input.asDraft) {
    if (invoice.balanceCents > 0) {
      await applyCreditToInvoice(tx, {
        organizationId: input.organizationId,
        memberId: input.memberId,
        invoiceId: invoice.id,
        today: input.today,
      });
    }
    const [refreshed] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoice.id))
      .limit(1);
    if (refreshed) invoice = refreshed;

    const [invoiceMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(
        and(eq(members.id, invoice.memberId), eq(members.organizationId, input.organizationId)),
      )
      .limit(1);
    await emitInvoiceIssued(tx, input.actor, {
      memberId: invoice.memberId,
      memberName: `${invoiceMember?.firstName ?? ''} ${invoiceMember?.lastName ?? ''}`.trim(),
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      totalCents: invoice.totalCents,
      dueDate: invoice.dueDate,
    });
  }

  await logAudit(
    input.actor,
    input.auditAction,
    { type: 'invoice', id: invoice.id },
    {
      number: invoice.number,
      memberId: invoice.memberId,
      totalCents: invoice.totalCents,
      status: invoice.status,
      chargeIds: input.chargeIds,
      ...(input.auditDiff ?? {}),
    },
    tx,
  );
  return invoice;
}

/** Create a numbered invoice from a member's open charges (manual billing). */
export async function createInvoice(
  ctx: BillingActor,
  input: CreateInvoiceInput,
): Promise<Invoice> {
  requireStaffPermission(ctx, 'invoices:manage');
  const parsed = parseInput(createInvoiceSchema, input);
  const today = todayIn(ctx);
  const issueDate = parsed.issueDate ?? today;
  const dueDate = parsed.dueDate ?? addDaysToDateOnly(issueDate, DEFAULT_INVOICE_DUE_DAYS);
  if (dueDate < issueDate) {
    throw new ValidationError('La fecha de vencimiento no puede ser anterior a la emisión.', [
      { path: 'dueDate', message: 'La fecha de vencimiento no puede ser anterior a la emisión.' },
    ]);
  }

  return getDb().transaction(async (tx) => {
    const [member] = await tx
      .select()
      .from(members)
      .where(and(eq(members.id, parsed.memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    if (!member) {
      throw new ValidationError('El miembro seleccionado no existe.', [
        { path: 'memberId', message: 'El miembro seleccionado no existe.' },
      ]);
    }
    await lockMemberFinance(tx, member.id);

    let selected: Array<typeof charges.$inferSelect>;
    if (parsed.chargeIds && parsed.chargeIds.length > 0) {
      const ids = [...new Set(parsed.chargeIds)];
      selected = await tx
        .select()
        .from(charges)
        .where(
          and(
            eq(charges.organizationId, ctx.organizationId),
            eq(charges.memberId, member.id),
            inArray(charges.id, ids),
          ),
        )
        .orderBy(asc(charges.dueDate), asc(charges.createdAt), asc(charges.id))
        .for('update');
      const notOpen = selected.filter((charge) => charge.status !== 'open');
      if (selected.length !== ids.length || notOpen.length > 0) {
        throw new ConflictError('Uno o más cargos no están abiertos o no pertenecen al miembro.');
      }
    } else {
      selected = await tx
        .select()
        .from(charges)
        .where(
          and(
            eq(charges.organizationId, ctx.organizationId),
            eq(charges.memberId, member.id),
            eq(charges.status, 'open'),
          ),
        )
        .orderBy(asc(charges.dueDate), asc(charges.createdAt), asc(charges.id))
        .for('update');
    }
    if (selected.length === 0) {
      throw new ValidationError('No hay cargos abiertos para facturar.', [
        { path: 'chargeIds', message: 'No hay cargos abiertos para facturar.' },
      ]);
    }

    return createInvoiceRecord(tx, {
      organizationId: ctx.organizationId,
      memberId: member.id,
      asDraft: parsed.asDraft ?? false,
      issueDate,
      dueDate,
      today,
      lines: selected.map((charge) => ({
        chargeId: charge.id,
        description: charge.description,
        quantity: 1,
        unitAmountCents: charge.amountCents,
        discountCents: charge.discountCents,
        sourceType: charge.sourceType,
        sourceId: charge.sourceId,
      })),
      chargeIds: selected.map((charge) => charge.id),
      createdByUserId: ctx.user.id,
      actor: ctx,
      auditAction: 'invoice.create',
      auditDiff: { issueDate, dueDate },
    });
  });
}

/** Issue a draft invoice: assigns final status, applies credit and queues notification. */
export async function issueInvoice(ctx: BillingActor, invoiceId: string): Promise<Invoice> {
  requireStaffPermission(ctx, 'invoices:manage');
  if (!isUuid(invoiceId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const today = todayIn(ctx);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1);
    if (!existing) throw new NotFoundError(NOT_FOUND_MESSAGE);
    if (existing.status !== 'draft') {
      throw new ConflictError('Solo las facturas en borrador se pueden emitir.');
    }
    await lockMemberFinance(tx, existing.memberId);
    const [locked] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!locked || locked.status !== 'draft') {
      throw new ConflictError('Solo las facturas en borrador se pueden emitir.');
    }

    const derived = deriveInvoiceStatus({
      currentStatus: 'issued',
      totalCents: locked.totalCents,
      balanceCents: locked.balanceCents,
      dueDate: locked.dueDate,
      today,
    });
    await tx
      .update(invoices)
      .set({ status: derived, updatedAt: new Date() })
      .where(and(eq(invoices.id, locked.id), eq(invoices.organizationId, ctx.organizationId)));

    if (locked.balanceCents > 0) {
      await applyCreditToInvoice(tx, {
        organizationId: ctx.organizationId,
        memberId: locked.memberId,
        invoiceId: locked.id,
        today,
      });
    }
    const [row] = await tx.select().from(invoices).where(eq(invoices.id, locked.id)).limit(1);
    if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);

    const [issueMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.id, row.memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    await emitInvoiceIssued(tx, ctx, {
      memberId: row.memberId,
      memberName: `${issueMember?.firstName ?? ''} ${issueMember?.lastName ?? ''}`.trim(),
      invoiceId: row.id,
      invoiceNumber: row.number,
      totalCents: row.totalCents,
      dueDate: row.dueDate,
    });
    await logAudit(
      ctx,
      'invoice.issue',
      { type: 'invoice', id: row.id },
      { before: { status: locked.status }, after: { status: row.status }, number: row.number },
      tx,
    );
    return row;
  });
}

/**
 * Void an invoice that has no confirmed payment allocations. Lines and history
 * are kept, linked charges return to `open` so they can be re-invoiced, and
 * the void is audited.
 */
export async function voidInvoice(
  ctx: BillingActor,
  invoiceId: string,
  input: VoidInvoiceInput,
): Promise<Invoice> {
  requireStaffPermission(ctx, 'invoices:manage');
  const parsed = parseInput(voidInvoiceSchema, input);
  if (!isUuid(invoiceId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1);
    if (!existing) throw new NotFoundError(NOT_FOUND_MESSAGE);
    if (existing.status === 'void') {
      throw new ConflictError('La factura ya está anulada.');
    }
    await lockMemberFinance(tx, existing.memberId);
    const [locked] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!locked) throw new NotFoundError(NOT_FOUND_MESSAGE);
    if (locked.status === 'void') throw new ConflictError('La factura ya está anulada.');

    const [allocatedRow] = await tx
      .select({ value: sql<string>`coalesce(sum(${paymentAllocations.amountCents}), 0)` })
      .from(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, ctx.organizationId),
          eq(paymentAllocations.invoiceId, locked.id),
        ),
      );
    const allocated = Number(allocatedRow?.value ?? 0);
    if (allocated > 0) {
      throw new ConflictError(
        'No se puede anular una factura con pagos aplicados. Anula primero los pagos.',
      );
    }

    const [row] = await tx
      .update(invoices)
      .set({
        status: 'void',
        balanceCents: 0,
        voidReason: parsed.reason,
        voidedAt: new Date(),
        voidedByUserId: ctx.user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(invoices.id, locked.id), eq(invoices.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);

    const lineRows = await tx
      .select({ chargeId: invoiceLines.chargeId })
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.organizationId, ctx.organizationId),
          eq(invoiceLines.invoiceId, locked.id),
        ),
      );
    const chargeIds = lineRows
      .map((line) => line.chargeId)
      .filter((id): id is string => typeof id === 'string');
    let returnedCharges = 0;
    if (chargeIds.length > 0) {
      const returned = await tx
        .update(charges)
        .set({ status: 'open', updatedAt: new Date() })
        .where(
          and(
            eq(charges.organizationId, ctx.organizationId),
            inArray(charges.id, chargeIds),
            eq(charges.status, 'invoiced'),
          ),
        )
        .returning({ id: charges.id });
      returnedCharges = returned.length;
    }

    await logAudit(
      ctx,
      'invoice.void',
      { type: 'invoice', id: row.id },
      {
        number: row.number,
        reason: parsed.reason,
        before: { status: locked.status, balanceCents: locked.balanceCents },
        after: { status: row.status, balanceCents: row.balanceCents },
        returnedChargeIds: chargeIds,
        returnedCharges,
      },
      tx,
    );
    return row;
  });
}

async function loadInvoicePayments(
  executor: DbExecutor,
  organizationId: string,
  invoiceId: string,
): Promise<InvoicePaymentSummary[]> {
  const allocationRows = await executor
    .select({
      payment: payments,
      allocatedCents: paymentAllocations.amountCents,
    })
    .from(paymentAllocations)
    .innerJoin(
      payments,
      and(
        eq(payments.id, paymentAllocations.paymentId),
        eq(payments.organizationId, paymentAllocations.organizationId),
      ),
    )
    .where(
      and(
        eq(paymentAllocations.organizationId, organizationId),
        eq(paymentAllocations.invoiceId, invoiceId),
      ),
    )
    .orderBy(asc(payments.createdAt), asc(payments.id));

  const [invoice] = await executor
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, organizationId)))
    .limit(1);

  // Payments recorded against this invoice with no allocation (e.g. pending
  // transfers or overpayments kept as credit) are listed too.
  const linked = invoice
    ? await executor
        .select()
        .from(payments)
        .where(and(eq(payments.organizationId, organizationId), eq(payments.invoiceId, invoice.id)))
        .orderBy(asc(payments.createdAt), asc(payments.id))
    : [];

  const byId = new Map<string, InvoicePaymentSummary>();
  for (const row of allocationRows) {
    byId.set(row.payment.id, {
      id: row.payment.id,
      receiptNumber: row.payment.receiptNumber,
      method: row.payment.method,
      status: row.payment.status,
      amountCents: row.payment.amountCents,
      allocatedCents: row.allocatedCents,
      paidAt: row.payment.paidAt,
      reference: row.payment.reference,
      createdAt: row.payment.createdAt,
    });
  }
  for (const payment of linked) {
    if (byId.has(payment.id)) continue;
    byId.set(payment.id, {
      id: payment.id,
      receiptNumber: payment.receiptNumber,
      method: payment.method,
      status: payment.status,
      amountCents: payment.amountCents,
      allocatedCents: 0,
      paidAt: payment.paidAt,
      reference: payment.reference,
      createdAt: payment.createdAt,
    });
  }
  return [...byId.values()].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
}

/** Load one invoice with lines, payments and member info, enforcing scope. */
export async function getInvoice(
  ctx: BillingActor,
  invoiceId: string,
  executor: DbExecutor = getDb(),
): Promise<InvoiceView> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  if (!isUuid(invoiceId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const [row] = await executor
    .select({ invoice: invoices, member: members })
    .from(invoices)
    .innerJoin(
      members,
      and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
    )
    .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);

  const scope = await billingScopeMemberIds(ctx, executor, canReadAllBilling(ctx));
  if (scope !== null && !scope.includes(row.invoice.memberId)) {
    throw new NotFoundError(NOT_FOUND_MESSAGE);
  }

  const lines = await executor
    .select()
    .from(invoiceLines)
    .where(
      and(
        eq(invoiceLines.organizationId, ctx.organizationId),
        eq(invoiceLines.invoiceId, row.invoice.id),
      ),
    )
    .orderBy(asc(invoiceLines.createdAt), asc(invoiceLines.id));
  const paymentSummaries = await loadInvoicePayments(executor, ctx.organizationId, row.invoice.id);
  const amountPaidCents = paymentSummaries
    .filter((payment) => payment.status === 'confirmed')
    .reduce((total, payment) => total + payment.allocatedCents, 0);

  return {
    ...row.invoice,
    member: {
      id: row.member.id,
      firstName: row.member.firstName,
      lastName: row.member.lastName,
      fullName: `${row.member.firstName} ${row.member.lastName}`.trim(),
      email: row.member.email,
      documentNumber: row.member.documentNumber,
    },
    lines,
    payments: paymentSummaries,
    amountPaidCents,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** List invoices visible to the actor with status/member/text filters. */
export async function listInvoices(
  ctx: BillingActor,
  query: Partial<ListInvoicesQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<InvoiceListResult> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  const parsed = parseInput(listInvoicesQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));

  const scope = await billingScopeMemberIds(ctx, executor, canReadAllBilling(ctx));
  const conditions = [eq(invoices.organizationId, ctx.organizationId)];
  if (scope !== null) {
    if (scope.length === 0) return { items: [], total: 0, page, pageSize };
    conditions.push(inArray(invoices.memberId, scope));
  }
  if (parsed.memberId) {
    if (scope !== null && !scope.includes(parsed.memberId)) {
      return { items: [], total: 0, page, pageSize };
    }
    conditions.push(eq(invoices.memberId, parsed.memberId));
  }
  if (parsed.status) conditions.push(eq(invoices.status, parsed.status));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    const fullName = sql`${members.firstName} || ' ' || ${members.lastName}`;
    conditions.push(
      or(
        ilike(invoices.number, term),
        ilike(members.firstName, term),
        ilike(members.lastName, term),
        ilike(fullName, term),
      )!,
    );
  }
  const where = and(...conditions);

  const [totalRow] = await executor
    .select({ value: count() })
    .from(invoices)
    .innerJoin(
      members,
      and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
    )
    .where(where);
  const rows = await executor
    .select({ invoice: invoices, firstName: members.firstName, lastName: members.lastName })
    .from(invoices)
    .innerJoin(
      members,
      and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
    )
    .where(where)
    .orderBy(desc(invoices.issueDate), desc(invoices.createdAt), desc(invoices.number))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: rows.map((row) => ({
      ...row.invoice,
      memberName: `${row.firstName} ${row.lastName}`.trim(),
    })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/** All invoices of a member (used by the member billing tab and statements). */
export async function listMemberInvoices(
  ctx: BillingActor,
  memberId: string,
  options: { includeDrafts?: boolean } = {},
  executor: DbExecutor = getDb(),
): Promise<Invoice[]> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  if (!isUuid(memberId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const scope = await billingScopeMemberIds(ctx, executor, canReadAllBilling(ctx));
  if (scope !== null && !scope.includes(memberId)) throw new NotFoundError(NOT_FOUND_MESSAGE);

  const conditions = [
    eq(invoices.organizationId, ctx.organizationId),
    eq(invoices.memberId, memberId),
  ];
  if (!options.includeDrafts) conditions.push(sql`${invoices.status} <> 'draft'`);
  return executor
    .select()
    .from(invoices)
    .where(and(...conditions))
    .orderBy(desc(invoices.issueDate), desc(invoices.createdAt), desc(invoices.number));
}

/**
 * Mark issued/partially-paid invoices past their due date as `overdue`.
 * Returns the number of invoices updated. Called by the billing run and can be
 * invoked from the nightly subscription status job.
 */
export async function markOverdueInvoices(
  executor: DbExecutor,
  organizationId: string,
  today: string,
): Promise<number> {
  const updated = await executor
    .update(invoices)
    .set({ status: 'overdue', updatedAt: new Date() })
    .where(
      and(
        eq(invoices.organizationId, organizationId),
        inArray(invoices.status, ['issued', 'partially_paid']),
        lt(invoices.dueDate, today),
        sql`${invoices.balanceCents} > 0`,
      ),
    )
    .returning({ id: invoices.id });
  return updated.length;
}

/** Unpaid invoice balances for a member (issued/partial/overdue), oldest first. */
export async function listOpenInvoicesForMember(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<Invoice[]> {
  return executor
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, organizationId),
        eq(invoices.memberId, memberId),
        inArray(invoices.status, ['issued', 'partially_paid', 'overdue']),
        sql`${invoices.balanceCents} > 0`,
      ),
    )
    .orderBy(asc(invoices.dueDate), asc(invoices.issueDate), asc(invoices.number));
}

export type ChargeSnapshot = {
  type: ChargeType;
  description: string;
  amountCents: number;
  discountCents: number;
  dueDate: string;
  sourceType: string | null;
  sourceId: string | null;
};
