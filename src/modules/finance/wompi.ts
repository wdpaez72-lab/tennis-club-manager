import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import {
  invoices,
  members,
  paymentWebhookEvents,
  payments,
  wompiTransactions,
  type WompiTransaction,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '@/lib/errors';
import { isUuid } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { emitPaymentReceipt } from '@/modules/notifications/events';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { buildSystemBillingActor } from './billing';
import { allocateDocumentNumber } from './documents';
import { canReadAllBilling, getInvoice } from './invoices';
import { allocatePaymentToInvoices } from './payments';
import { lockMemberFinance, resolveOwnScopeMemberIds } from './shared';
import {
  getAppUrl,
  getPaymentGateway,
  type GatewayStatus,
  type GatewayTransaction,
  type PaymentGateway,
  type WebhookVerification,
} from './gateways';

const TX_NOT_FOUND = 'No se encontró la transacción de pago en línea solicitada.';
const GATEWAY_DISABLED_MESSAGE = 'El pago en línea no está disponible en este momento.';

export type WompiTransactionStatus = WompiTransaction['status'];

export interface WompiTransactionView extends WompiTransaction {
  invoiceNumber: string;
  memberName: string;
  receiptNumber: string | null;
}

export interface WompiTransactionListResult {
  items: WompiTransactionView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface WebhookProcessResult {
  status: number;
  body: Record<string, unknown>;
}

export interface GatewayUpdateResult {
  result: string;
  paymentId?: string;
  receiptNumber?: string;
  reviewReason?: string;
}

export function generateWompiReference(): string {
  return `WOM-${Date.now().toString(36).toUpperCase()}-${randomBytes(6).toString('hex').toUpperCase()}`;
}

function assertPayOnlinePermission(ctx: BillingActor): void {
  if (!ctx.permissions.includes('invoices:pay') || !ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:pay' },
    });
  }
}

/**
 * Start a Wompi Web Checkout for the full outstanding balance of an invoice.
 * Member-scoped (own scope or staff with `invoices:pay`). Creates a `created`
 * transaction with an unguessable reference and returns the hosted checkout
 * URL. Partial online payments are intentionally out of scope in v1.
 */
export async function startCheckout(
  ctx: BillingActor,
  invoiceId: string,
): Promise<{ transaction: WompiTransaction; checkoutUrl: string }> {
  assertPayOnlinePermission(ctx);
  const gateway = getPaymentGateway();
  if (!gateway.configured) {
    throw new ServiceUnavailableError(GATEWAY_DISABLED_MESSAGE);
  }
  const view = await getInvoice(ctx, invoiceId);
  if (view.status === 'draft' || view.status === 'void') {
    throw new ConflictError('La factura no está disponible para pago en línea.');
  }
  if (view.balanceCents <= 0) {
    throw new ConflictError('La factura no tiene saldo pendiente para pagar en línea.');
  }

  return getDb().transaction(async (tx) => {
    await lockMemberFinance(tx, view.memberId);
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!invoice) throw new NotFoundError(TX_NOT_FOUND);
    if (invoice.status === 'draft' || invoice.status === 'void' || invoice.balanceCents <= 0) {
      throw new ConflictError('La factura no tiene saldo pendiente para pagar en línea.');
    }
    const amountCents = invoice.balanceCents;
    const currency = invoice.currency || ctx.settings.currency || 'COP';
    const reference = generateWompiReference();
    const redirectUrl = `${getAppUrl()}/payments/result?reference=${encodeURIComponent(reference)}`;
    const session = await gateway.createCheckout({
      reference,
      amountCents,
      currency,
      redirectUrl,
      customerEmail: view.member.email,
      description: `Factura ${invoice.number}`,
    });
    const [row] = await tx
      .insert(wompiTransactions)
      .values({
        organizationId: ctx.organizationId,
        invoiceId: invoice.id,
        memberId: invoice.memberId,
        reference,
        amountCents,
        currency,
        status: 'created',
        wompiTransactionId: session.wompiTransactionId ?? null,
        checkoutUrl: session.checkoutUrl,
        createdByUserId: ctx.user.id,
      })
      .returning();
    if (!row) throw new Error('No se pudo registrar la transacción en línea.');
    await logAudit(
      ctx,
      'wompi.checkout_start',
      { type: 'wompi_transaction', id: row.id },
      {
        invoiceId: invoice.id,
        reference,
        amountCents,
        currency,
        provider: gateway.provider,
      },
      tx,
    );
    return { transaction: row, checkoutUrl: session.checkoutUrl };
  });
}

async function loadTransactionView(
  executor: DbExecutor,
  organizationId: string,
  transactionId: string,
): Promise<WompiTransactionView | null> {
  const [row] = await executor
    .select({
      transaction: wompiTransactions,
      invoiceNumber: invoices.number,
      firstName: members.firstName,
      lastName: members.lastName,
      receiptNumber: payments.receiptNumber,
    })
    .from(wompiTransactions)
    .innerJoin(
      invoices,
      and(
        eq(invoices.id, wompiTransactions.invoiceId),
        eq(invoices.organizationId, wompiTransactions.organizationId),
      ),
    )
    .innerJoin(
      members,
      and(
        eq(members.id, wompiTransactions.memberId),
        eq(members.organizationId, wompiTransactions.organizationId),
      ),
    )
    .leftJoin(
      payments,
      and(
        eq(payments.id, wompiTransactions.paymentId),
        eq(payments.organizationId, wompiTransactions.organizationId),
      ),
    )
    .where(
      and(
        eq(wompiTransactions.id, transactionId),
        eq(wompiTransactions.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    ...row.transaction,
    invoiceNumber: row.invoiceNumber,
    memberName: `${row.firstName} ${row.lastName}`.trim(),
    receiptNumber: row.receiptNumber ?? null,
  };
}

interface ApplyUpdateOptions {
  source: 'webhook' | 'return' | 'reconcile' | 'manual_reconcile';
}

/**
 * Idempotent state transition for a gateway transaction report (webhook,
 * return-page lookup or reconciliation). Locks the transaction row, validates
 * reference/currency/amount against the stored transaction and the invoice's
 * current balance, and on an exact match confirms a `wompi` payment with its
 * receipt, allocation and notification. Mismatches never create a payment:
 * the transaction is flagged `approved` without `paymentId` for staff review.
 */
export async function applyGatewayTransaction(
  organizationId: string,
  gatewayTx: GatewayTransaction,
  options: ApplyUpdateOptions,
): Promise<GatewayUpdateResult> {
  const actor = await buildSystemBillingActor(organizationId);
  const now = new Date();
  const today = getDateKeyInTimeZone(now, actor.settings.timezone);

  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(wompiTransactions)
      .where(
        and(
          eq(wompiTransactions.organizationId, organizationId),
          eq(wompiTransactions.reference, gatewayTx.reference),
        ),
      )
      .limit(1)
      .for('update');
    if (!row) return { result: 'unknown_reference' };

    if (row.wompiTransactionId && row.wompiTransactionId !== gatewayTx.id) {
      await tx
        .update(wompiTransactions)
        .set({
          statusMessage: 'Identificador de transacción de Wompi no coincide; requiere revisión',
          payload: gatewayTx.payload,
          updatedAt: now,
        })
        .where(
          and(
            eq(wompiTransactions.id, row.id),
            eq(wompiTransactions.organizationId, organizationId),
          ),
        );
      await logAudit(
        actor,
        'wompi.mismatch',
        { type: 'wompi_transaction', id: row.id },
        {
          reason: 'transaction_id_mismatch',
          storedTransactionId: row.wompiTransactionId,
          incomingTransactionId: gatewayTx.id,
          source: options.source,
        },
        tx,
      );
      return { result: 'review:transaction_id_mismatch', reviewReason: 'transaction_id_mismatch' };
    }

    // Already approved with a linked payment: never create a second payment.
    if (row.status === 'approved' && row.paymentId) {
      return { result: 'already_processed', paymentId: row.paymentId };
    }
    if (row.status === 'approved' && gatewayTx.status !== 'approved') {
      return { result: 'ignored_final' };
    }
    if (
      gatewayTx.status !== 'approved' &&
      (row.status === 'declined' || row.status === 'voided' || row.status === 'error') &&
      row.status === gatewayTx.status
    ) {
      return { result: 'already_final' };
    }

    if (gatewayTx.status === 'pending') {
      await tx
        .update(wompiTransactions)
        .set({
          status: row.status === 'created' ? 'pending' : row.status,
          wompiTransactionId: gatewayTx.id,
          payload: gatewayTx.payload,
          statusMessage: gatewayTx.statusMessage ?? row.statusMessage,
          updatedAt: now,
        })
        .where(
          and(
            eq(wompiTransactions.id, row.id),
            eq(wompiTransactions.organizationId, organizationId),
          ),
        );
      return { result: 'pending' };
    }

    if (
      gatewayTx.status === 'declined' ||
      gatewayTx.status === 'voided' ||
      gatewayTx.status === 'error'
    ) {
      const message =
        gatewayTx.statusMessage ??
        (gatewayTx.status === 'declined'
          ? 'Pago rechazado por Wompi'
          : gatewayTx.status === 'voided'
            ? 'Transacción anulada en Wompi'
            : 'Error al procesar el pago en Wompi');
      await tx
        .update(wompiTransactions)
        .set({
          status: gatewayTx.status,
          wompiTransactionId: gatewayTx.id,
          payload: gatewayTx.payload,
          statusMessage: message,
          processedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(wompiTransactions.id, row.id),
            eq(wompiTransactions.organizationId, organizationId),
          ),
        );
      await logAudit(
        actor,
        `wompi.transaction_${gatewayTx.status}`,
        { type: 'wompi_transaction', id: row.id },
        {
          invoiceId: row.invoiceId,
          reference: row.reference,
          wompiTransactionId: gatewayTx.id,
          amountCents: row.amountCents,
          message,
          source: options.source,
        },
        tx,
      );
      return { result: gatewayTx.status };
    }

    // APPROVED — validate amount/currency/invoice state before applying money.
    await lockMemberFinance(tx, row.memberId);
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, row.invoiceId), eq(invoices.organizationId, organizationId)))
      .limit(1)
      .for('update');
    const flagReview = async (reason: string, message: string): Promise<GatewayUpdateResult> => {
      await tx
        .update(wompiTransactions)
        .set({
          status: 'approved',
          wompiTransactionId: gatewayTx.id,
          // Keep the amount Wompi actually reports so staff can resolve the
          // mismatch with the real received amount (the initiated amount is
          // preserved in the audit entry below).
          amountCents: gatewayTx.amountCents,
          payload: gatewayTx.payload,
          statusMessage: message,
          processedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(wompiTransactions.id, row.id),
            eq(wompiTransactions.organizationId, organizationId),
          ),
        );
      await logAudit(
        actor,
        'wompi.mismatch',
        { type: 'wompi_transaction', id: row.id },
        {
          reason,
          invoiceId: row.invoiceId,
          reference: row.reference,
          expectedAmountCents: row.amountCents,
          receivedAmountCents: gatewayTx.amountCents,
          invoiceBalanceCents: invoice?.balanceCents ?? null,
          currency: gatewayTx.currency,
          source: options.source,
        },
        tx,
      );
      return { result: `review:${reason}`, reviewReason: reason };
    };

    if (!invoice)
      return flagReview(
        'invoice_not_found',
        'Pago aprobado sin factura asociada; requiere revisión',
      );
    if (row.memberId !== invoice.memberId) {
      return flagReview(
        'member_mismatch',
        'Pago aprobado con miembro distinto al de la factura; requiere revisión',
      );
    }
    if (
      gatewayTx.currency.toUpperCase() !== row.currency.toUpperCase() ||
      row.currency.toUpperCase() !== invoice.currency.toUpperCase()
    ) {
      return flagReview(
        'currency_mismatch',
        'Pago aprobado con moneda distinta; requiere revisión',
      );
    }
    if (gatewayTx.amountCents !== row.amountCents) {
      return flagReview(
        'amount_mismatch',
        'Pago aprobado con monto distinto al iniciado; requiere revisión',
      );
    }
    if (
      invoice.status !== 'issued' &&
      invoice.status !== 'partially_paid' &&
      invoice.status !== 'overdue'
    ) {
      return flagReview('invoice_not_payable', 'La factura ya no admite pagos; requiere revisión');
    }
    if (invoice.balanceCents <= 0) {
      return flagReview(
        'already_paid',
        'La factura ya fue pagada; el pago queda como crédito a revisar',
      );
    }
    if (gatewayTx.amountCents !== invoice.balanceCents) {
      return flagReview(
        'amount_mismatch',
        'El saldo de la factura cambió desde el inicio del pago; requiere revisión',
      );
    }

    const receiptNumber = (await allocateDocumentNumber(tx, organizationId, 'receipt')).number;
    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId,
        memberId: invoice.memberId,
        invoiceId: invoice.id,
        method: 'wompi',
        status: 'confirmed',
        amountCents: gatewayTx.amountCents,
        currency: invoice.currency,
        reference: row.reference,
        notes: 'Pago en línea Wompi',
        gateway: 'wompi',
        gatewayTransactionId: gatewayTx.id,
        checkoutReference: row.reference,
        receiptNumber,
        receivedByUserId: null,
        confirmedByUserId: null,
        paidAt: now,
      })
      .returning();
    if (!payment) throw new Error('No se pudo registrar el pago de Wompi.');

    const allocated = await allocatePaymentToInvoices(tx, {
      organizationId,
      payment,
      preferredInvoiceId: invoice.id,
      today,
    });

    await tx
      .update(wompiTransactions)
      .set({
        status: 'approved',
        wompiTransactionId: gatewayTx.id,
        paymentId: payment.id,
        payload: gatewayTx.payload,
        statusMessage: gatewayTx.statusMessage ?? 'Pago aprobado',
        processedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(wompiTransactions.id, row.id), eq(wompiTransactions.organizationId, organizationId)),
      );

    const [wompiMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.id, payment.memberId), eq(members.organizationId, organizationId)))
      .limit(1);
    await emitPaymentReceipt(tx, actor, {
      memberId: payment.memberId,
      memberName: `${wompiMember?.firstName ?? ''} ${wompiMember?.lastName ?? ''}`.trim(),
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      amountCents: payment.amountCents,
      method: payment.method,
    });
    await logAudit(
      actor,
      'wompi.payment_approved',
      { type: 'payment', id: payment.id },
      {
        transactionId: row.id,
        invoiceId: invoice.id,
        reference: row.reference,
        wompiTransactionId: gatewayTx.id,
        amountCents: payment.amountCents,
        receiptNumber: payment.receiptNumber,
        allocations: allocated.allocations,
        creditCents: allocated.creditCents,
        source: options.source,
      },
      tx,
    );
    await logAudit(
      actor,
      'payment.confirm',
      { type: 'payment', id: payment.id },
      {
        method: 'wompi',
        receiptNumber: payment.receiptNumber,
        amountCents: payment.amountCents,
        reference: row.reference,
        gatewayTransactionId: gatewayTx.id,
        source: 'wompi',
      },
      tx,
    );
    return {
      result: 'approved',
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber ?? undefined,
    };
  });
}

function providerKey(provider: PaymentGateway['provider']): string {
  return provider === 'disabled' ? 'wompi' : provider;
}

/**
 * Verify and process a raw gateway webhook delivery. Invalid signatures are
 * stored with `signatureValid=false` and rejected (401). Valid deliveries are
 * recorded idempotently by event checksum; replays of processed events are
 * acknowledged without touching the ledger.
 */
export async function processWompiWebhook(
  rawBody: string,
  options: { headers?: Headers; gateway?: PaymentGateway } = {},
): Promise<WebhookProcessResult> {
  const gateway = options.gateway ?? getPaymentGateway();
  const provider = providerKey(gateway.provider);
  const verification: WebhookVerification = gateway.verifyWebhook(rawBody, options.headers);
  let parsedPayload: unknown = verification.payload;
  if (parsedPayload === null || parsedPayload === undefined) {
    try {
      parsedPayload = JSON.parse(rawBody);
    } catch {
      parsedPayload = null;
    }
  }

  if (!verification.valid) {
    try {
      await getDb()
        .insert(paymentWebhookEvents)
        .values({
          provider,
          eventId: verification.eventId,
          payload: parsedPayload,
          signatureValid: false,
          processingResult: `invalid_signature:${verification.reason ?? 'invalid'}`,
          processedAt: new Date(),
        })
        .onConflictDoNothing({
          target: [paymentWebhookEvents.provider, paymentWebhookEvents.eventId],
        });
    } catch (error) {
      console.error('[wompi] No se pudo registrar el evento inválido', error);
    }
    return {
      status: 401,
      body: { received: false, error: 'INVALID_SIGNATURE' },
    };
  }

  // Record the event idempotently. An existing unprocessed row is retried.
  let eventRowId: string | null = null;
  const inserted = await getDb()
    .insert(paymentWebhookEvents)
    .values({
      provider,
      eventId: verification.eventId,
      payload: parsedPayload,
      signatureValid: true,
    })
    .onConflictDoNothing({
      target: [paymentWebhookEvents.provider, paymentWebhookEvents.eventId],
    })
    .returning({ id: paymentWebhookEvents.id });
  if (inserted.length > 0) {
    eventRowId = inserted[0]!.id;
  } else {
    const [existing] = await getDb()
      .select()
      .from(paymentWebhookEvents)
      .where(
        and(
          eq(paymentWebhookEvents.provider, provider),
          eq(paymentWebhookEvents.eventId, verification.eventId),
        ),
      )
      .limit(1);
    if (existing?.processedAt) {
      return {
        status: 200,
        body: { received: true, duplicate: true, result: existing.processingResult },
      };
    }
    eventRowId = existing?.id ?? null;
  }

  const finish = async (result: string): Promise<WebhookProcessResult> => {
    if (eventRowId) {
      await getDb()
        .update(paymentWebhookEvents)
        .set({ processingResult: result, processedAt: new Date() })
        .where(eq(paymentWebhookEvents.id, eventRowId));
    }
    return { status: 200, body: { received: true, result } };
  };

  if (!verification.transaction) {
    return finish(
      verification.eventType === 'transaction.updated' ? 'malformed_transaction' : 'ignored_event',
    );
  }

  try {
    // The organization is resolved from the reference stored in our ledger.
    const [txRow] = await getDb()
      .select({ organizationId: wompiTransactions.organizationId })
      .from(wompiTransactions)
      .where(eq(wompiTransactions.reference, verification.transaction.reference))
      .limit(1);
    if (!txRow) return finish('unknown_reference');
    const applied = await applyGatewayTransaction(txRow.organizationId, verification.transaction, {
      source: 'webhook',
    });
    return finish(applied.result);
  } catch (error) {
    console.error('[wompi] Error procesando webhook', error);
    return {
      status: 500,
      body: { received: false, error: 'PROCESSING_ERROR' },
    };
  }
}

export interface WompiReturnStatus {
  transaction: WompiTransactionView;
  invoiceId: string;
  invoiceNumber: string;
  receiptNumber: string | null;
  gatewayConfigured: boolean;
}

/**
 * Resolve the status shown on the return page from our own ledger (never from
 * query parameters alone). If the member returned with Wompi's transaction id
 * and the transaction is still pending, it is stored and looked up via the
 * gateway API; webhooks remain the source of truth.
 */
export async function getWompiReturnStatus(
  ctx: BillingActor,
  reference: string,
  transactionIdParam?: string | null,
): Promise<WompiReturnStatus> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  const referenceClean = reference.trim().slice(0, 120);
  if (!referenceClean) throw new NotFoundError(TX_NOT_FOUND);
  const [row] = await getDb()
    .select()
    .from(wompiTransactions)
    .where(
      and(
        eq(wompiTransactions.organizationId, ctx.organizationId),
        eq(wompiTransactions.reference, referenceClean),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError(TX_NOT_FOUND);
  if (!canReadAllBilling(ctx)) {
    const scope = await resolveOwnScopeMemberIds(ctx, getDb());
    if (!scope.includes(row.memberId)) throw new NotFoundError(TX_NOT_FOUND);
  }

  const gateway = getPaymentGateway();
  let transactionId = row.wompiTransactionId;
  const providedId =
    typeof transactionIdParam === 'string' && transactionIdParam.trim().length <= 128
      ? transactionIdParam.trim()
      : null;
  if (!transactionId && providedId) {
    transactionId = providedId;
    await getDb()
      .update(wompiTransactions)
      .set({
        wompiTransactionId: providedId,
        status: row.status === 'created' ? 'pending' : row.status,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(wompiTransactions.id, row.id),
          eq(wompiTransactions.organizationId, ctx.organizationId),
        ),
      );
  }

  const currentStatus = row.status;
  if (
    gateway.configured &&
    transactionId &&
    (currentStatus === 'created' || currentStatus === 'pending')
  ) {
    try {
      const fetched = await gateway.fetchTransaction(transactionId);
      if (fetched.reference === row.reference) {
        await applyGatewayTransaction(ctx.organizationId, fetched, { source: 'return' });
      }
    } catch (error) {
      console.warn('[wompi] No se pudo consultar la transacción en el retorno', error);
    }
  }

  const view = await loadTransactionView(getDb(), ctx.organizationId, row.id);
  if (!view) throw new NotFoundError(TX_NOT_FOUND);
  return {
    transaction: view,
    invoiceId: view.invoiceId,
    invoiceNumber: view.invoiceNumber,
    receiptNumber: view.receiptNumber,
    gatewayConfigured: gateway.configured,
  };
}

/** Staff retry of gateway reconciliation for one pending/created transaction. */
export async function retryWompiTransaction(
  ctx: BillingActor,
  transactionId: string,
): Promise<WompiTransactionView> {
  requireStaffPermission(ctx, 'payments:reconcile');
  if (!isUuid(transactionId)) throw new NotFoundError(TX_NOT_FOUND);
  const [row] = await getDb()
    .select()
    .from(wompiTransactions)
    .where(
      and(
        eq(wompiTransactions.id, transactionId),
        eq(wompiTransactions.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError(TX_NOT_FOUND);
  if (row.status === 'created' || row.status === 'pending') {
    const gateway = getPaymentGateway();
    if (!gateway.configured) throw new ServiceUnavailableError(GATEWAY_DISABLED_MESSAGE);
    if (!row.wompiTransactionId) {
      throw new ValidationError('La transacción aún no tiene un identificador de Wompi.', [
        {
          path: 'transactionId',
          message: 'La transacción aún no tiene un identificador de Wompi.',
        },
      ]);
    }
    const fetched = await gateway.fetchTransaction(row.wompiTransactionId);
    if (fetched.reference === row.reference) {
      await applyGatewayTransaction(ctx.organizationId, fetched, { source: 'manual_reconcile' });
    }
  }
  const view = await loadTransactionView(getDb(), ctx.organizationId, row.id);
  if (!view) throw new NotFoundError(TX_NOT_FOUND);
  await logAudit(
    ctx,
    'wompi.reconcile_requested',
    { type: 'wompi_transaction', id: row.id },
    {
      previousStatus: row.status,
      status: view.status,
    },
  );
  return view;
}

export interface WompiReconcileResult {
  checked: number;
  approved: number;
  declined: number;
  other: number;
  errors: number;
}

/**
 * Reconciliation job (`wompi.reconcile`): poll the gateway for pending/created
 * transactions older than the configured age and apply the same idempotent
 * transition used by webhooks.
 */
export async function reconcilePendingWompiTransactions(
  organizationId: string,
  options: { olderThanMinutes?: number; now?: Date; gateway?: PaymentGateway } = {},
): Promise<WompiReconcileResult> {
  const gateway = options.gateway ?? getPaymentGateway();
  const result: WompiReconcileResult = {
    checked: 0,
    approved: 0,
    declined: 0,
    other: 0,
    errors: 0,
  };
  if (!gateway.configured) return result;
  const now = options.now ?? new Date();
  const minutes = options.olderThanMinutes ?? 5;
  const cutoff = new Date(now.getTime() - Math.max(0, minutes) * 60_000);
  const rows = await getDb()
    .select()
    .from(wompiTransactions)
    .where(
      and(
        eq(wompiTransactions.organizationId, organizationId),
        inArray(wompiTransactions.status, ['created', 'pending']),
        isNotNull(wompiTransactions.wompiTransactionId),
        lt(wompiTransactions.createdAt, cutoff),
      ),
    )
    .orderBy(asc(wompiTransactions.createdAt))
    .limit(100);
  for (const row of rows) {
    result.checked += 1;
    try {
      const fetched = await gateway.fetchTransaction(row.wompiTransactionId!);
      if (fetched.reference !== row.reference) {
        result.errors += 1;
        continue;
      }
      const applied = await applyGatewayTransaction(organizationId, fetched, {
        source: 'reconcile',
      });
      if (applied.result === 'approved' || applied.result === 'already_processed')
        result.approved += 1;
      else if (
        applied.result === 'declined' ||
        applied.result === 'voided' ||
        applied.result === 'error'
      ) {
        result.declined += 1;
      } else result.other += 1;
    } catch (error) {
      console.error('[wompi] Error conciliando transacción', row.id, error);
      result.errors += 1;
    }
  }
  return result;
}

/** Worker handler for `wompi.reconcile` jobs. */
export async function processWompiReconcileJob(
  organizationId: string,
): Promise<WompiReconcileResult> {
  const env = (await import('@/lib/env')).getServerEnv();
  return reconcilePendingWompiTransactions(organizationId, {
    olderThanMinutes: env.WOMPI_RECONCILE_AGE_MINUTES,
  });
}

export interface ResolvedWompiMismatch {
  paymentId: string;
  receiptNumber: string;
  transaction: WompiTransaction;
}

/**
 * Staff resolution for an approved transaction that could not be applied
 * automatically (amount/currency/state mismatch): records the received money as
 * a confirmed Wompi payment applied to the original invoice and any excess as
 * account credit. Audited.
 */
export async function resolveWompiMismatch(
  ctx: BillingActor,
  transactionId: string,
): Promise<ResolvedWompiMismatch> {
  requireStaffPermission(ctx, 'payments:reconcile');
  if (!isUuid(transactionId)) throw new NotFoundError(TX_NOT_FOUND);
  const now = new Date();
  const today = getDateKeyInTimeZone(now, ctx.settings.timezone);
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(wompiTransactions)
      .where(
        and(
          eq(wompiTransactions.id, transactionId),
          eq(wompiTransactions.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!row) throw new NotFoundError(TX_NOT_FOUND);
    if (row.status !== 'approved') {
      throw new ConflictError(
        'Solo las transacciones aprobadas pendientes de revisión se pueden resolver.',
      );
    }
    if (row.paymentId) {
      throw new ConflictError('La transacción ya tiene un pago asociado.');
    }
    await lockMemberFinance(tx, row.memberId);
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, row.invoiceId), eq(invoices.organizationId, ctx.organizationId)))
      .limit(1);
    if (!invoice) throw new NotFoundError('No se encontró la factura de la transacción.');
    const receiptNumber = (await allocateDocumentNumber(tx, ctx.organizationId, 'receipt')).number;
    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId: ctx.organizationId,
        memberId: row.memberId,
        invoiceId: row.invoiceId,
        method: 'wompi',
        status: 'confirmed',
        amountCents: row.amountCents,
        currency: row.currency,
        reference: row.reference,
        notes: 'Pago Wompi conciliado manualmente',
        gateway: 'wompi',
        gatewayTransactionId: row.wompiTransactionId,
        checkoutReference: row.reference,
        receiptNumber,
        receivedByUserId: ctx.user.id,
        confirmedByUserId: ctx.user.id,
        paidAt: now,
      })
      .returning();
    if (!payment) throw new Error('No se pudo registrar el pago conciliado.');
    const allocated = await allocatePaymentToInvoices(tx, {
      organizationId: ctx.organizationId,
      payment,
      preferredInvoiceId: row.invoiceId,
      today,
    });
    const [updated] = await tx
      .update(wompiTransactions)
      .set({
        paymentId: payment.id,
        statusMessage: 'Resuelto manualmente por finanzas',
        processedAt: row.processedAt ?? now,
        updatedAt: now,
      })
      .where(
        and(
          eq(wompiTransactions.id, row.id),
          eq(wompiTransactions.organizationId, ctx.organizationId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError(TX_NOT_FOUND);
    const [resolvedMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.id, payment.memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    await emitPaymentReceipt(tx, ctx, {
      memberId: payment.memberId,
      memberName: `${resolvedMember?.firstName ?? ''} ${resolvedMember?.lastName ?? ''}`.trim(),
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      amountCents: payment.amountCents,
      method: payment.method,
    });
    await logAudit(
      ctx,
      'wompi.mismatch_resolved',
      { type: 'wompi_transaction', id: row.id },
      {
        paymentId: payment.id,
        invoiceId: row.invoiceId,
        reference: row.reference,
        amountCents: payment.amountCents,
        receiptNumber: payment.receiptNumber,
        allocations: allocated.allocations,
        creditCents: allocated.creditCents,
        previousMessage: row.statusMessage,
      },
      tx,
    );
    return { paymentId: payment.id, receiptNumber, transaction: updated };
  });
}

/** Staff list of online payment transactions with invoice/member/receipt info. */
export async function listWompiTransactions(
  ctx: BillingActor,
  query: { status?: string } = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<WompiTransactionListResult> {
  requireStaffPermission(ctx, 'payments:reconcile');
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const statuses: WompiTransactionStatus[] = [
    'created',
    'pending',
    'approved',
    'declined',
    'voided',
    'error',
  ];
  const status = statuses.includes(query.status as WompiTransactionStatus)
    ? (query.status as WompiTransactionStatus)
    : undefined;
  const conditions = [eq(wompiTransactions.organizationId, ctx.organizationId)];
  if (status) conditions.push(eq(wompiTransactions.status, status));
  const where = and(...conditions);
  const [totalRow] = await executor.select({ value: count() }).from(wompiTransactions).where(where);
  const rows = await executor
    .select({ id: wompiTransactions.id })
    .from(wompiTransactions)
    .where(where)
    .orderBy(desc(wompiTransactions.createdAt), desc(wompiTransactions.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const items: WompiTransactionView[] = [];
  for (const row of rows) {
    const view = await loadTransactionView(executor, ctx.organizationId, row.id);
    if (view) items.push(view);
  }
  return { items, total: Number(totalRow?.value ?? 0), page, pageSize };
}

export interface WebhookEventListItem {
  id: string;
  provider: string;
  eventId: string;
  signatureValid: boolean;
  processingResult: string | null;
  receivedAt: Date;
  processedAt: Date | null;
}

export async function listPaymentWebhookEvents(
  ctx: BillingActor,
  limit = 15,
  executor: DbExecutor = getDb(),
): Promise<WebhookEventListItem[]> {
  requireStaffPermission(ctx, 'payments:reconcile');
  const rows = await executor
    .select({
      id: paymentWebhookEvents.id,
      provider: paymentWebhookEvents.provider,
      eventId: paymentWebhookEvents.eventId,
      signatureValid: paymentWebhookEvents.signatureValid,
      processingResult: paymentWebhookEvents.processingResult,
      receivedAt: paymentWebhookEvents.receivedAt,
      processedAt: paymentWebhookEvents.processedAt,
    })
    .from(paymentWebhookEvents)
    .orderBy(desc(paymentWebhookEvents.receivedAt))
    .limit(Math.min(100, Math.max(1, limit)));
  return rows;
}

/** Test helper: list webhook events for a given transaction reference payload. */
export async function findWebhookEventsForReference(
  executor: DbExecutor,
  reference: string,
): Promise<Array<{ eventId: string; signatureValid: boolean; processingResult: string | null }>> {
  const rows = await executor
    .select()
    .from(paymentWebhookEvents)
    .orderBy(asc(paymentWebhookEvents.receivedAt));
  return rows
    .filter((row) => JSON.stringify(row.payload ?? {}).includes(reference))
    .map((row) => ({
      eventId: row.eventId,
      signatureValid: row.signatureValid,
      processingResult: row.processingResult,
    }));
}

export type { GatewayStatus };
