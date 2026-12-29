import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, count, eq } from 'drizzle-orm';
import { POST as webhookPOST } from '@/app/api/wompi/webhook/route';
import {
  auditLogs,
  members,
  notificationDeliveries,
  notifications,
  paymentAllocations,
  paymentWebhookEvents,
  payments,
  users,
  wompiTransactions,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { resetServerEnvCache } from '@/lib/env';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '@/lib/errors';
import {
  computeWompiEventChecksum,
  getPaymentGateway,
  isPaymentGatewayConfigured,
  MOCK_EVENTS_SECRET,
  MockGateway,
  setPaymentGatewayForTesting,
  type CheckoutRequest,
  type CheckoutSession,
  type GatewayTransaction,
  type WompiWebhookBody,
} from '@/modules/finance/gateways';
import { createCharge } from '@/modules/finance/charges';
import { createInvoice, getInvoice } from '@/modules/finance/invoices';
import { getMemberAccountSummary, recordPayment } from '@/modules/finance/payments';
import { jobHandlers } from '@/modules/jobs/handlers';
import { createMember } from '@/modules/members/service';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import {
  getWompiReturnStatus,
  listPaymentWebhookEvents,
  listWompiTransactions,
  processWompiWebhook,
  reconcilePendingWompiTransactions,
  resolveWompiMismatch,
  retryWompiTransaction,
  startCheckout,
} from '@/modules/finance/wompi';
import { assignRole, createUser, resetAndSeed, seedAdminCredentials } from './helpers';

const db = () => getDb();
const TZ = 'America/Bogota';

class TestGateway extends MockGateway {
  fetched: GatewayTransaction | null = null;
  lastCheckoutRequest: CheckoutRequest | null = null;

  override async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    this.lastCheckoutRequest = request;
    return super.createCheckout(request);
  }

  override async fetchTransaction(id: string): Promise<GatewayTransaction> {
    if (this.fetched) return this.fetched;
    return super.fetchTransaction(id);
  }
}

type TestUser = { id: string; name: string; email: string };
let adminCtx: OrgContext;
let today: string;
let gateway: TestGateway;

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: 'session-wompi-test' } });
}

let counter = 0;
async function makeMember() {
  counter += 1;
  const firstName = 'Socia';
  const lastName = `Wompi ${counter}`;
  const email = `wompi.${counter}.${Date.now()}@club.test`;
  const member = await createMember(adminCtx, {
    firstName,
    lastName,
    birthDate: '1991-01-01',
    email,
    documentNumber: `WOM-${counter}-${Date.now()}`,
  });
  const user = await createUser({ name: `${firstName} ${lastName}`, email });
  await assignRole(user.id, adminCtx.organizationId, 'member');
  await db().update(members).set({ userId: user.id }).where(eq(members.id, member.id));
  return { member, ctx: await ctxFor(user) };
}

async function makeInvoice(
  memberId: string,
  amountCents: number,
): Promise<{ id: string; balanceCents: number }> {
  const charge = await createCharge(adminCtx, {
    memberId,
    type: 'one_off',
    description: `Servicio ${counter}-${amountCents}`,
    amountCents,
    dueDate: today,
  });
  return createInvoice(adminCtx, {
    memberId,
    chargeIds: [charge.id],
    issueDate: today,
    dueDate: addDaysToDateOnly(today, 15),
  });
}

function signedEvent(input: {
  reference: string;
  transactionId: string;
  status?: string;
  amountCents: number;
  currency?: string;
  timestamp?: number;
}): { raw: string; payload: WompiWebhookBody; eventId: string } {
  const payload: WompiWebhookBody = {
    event: 'transaction.updated',
    data: {
      transaction: {
        id: input.transactionId,
        reference: input.reference,
        status: input.status ?? 'APPROVED',
        amount_in_cents: input.amountCents,
        currency: input.currency ?? 'COP',
        status_message: `Estado ${input.status ?? 'APPROVED'}`,
        payment_method_type: 'CARD',
      },
    },
    environment: 'test',
    signature: {
      properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
      checksum: '',
    },
    timestamp: input.timestamp ?? Math.floor(Date.now() / 1000),
    sent_at: new Date().toISOString(),
  };
  const computed = computeWompiEventChecksum(payload, MOCK_EVENTS_SECRET);
  payload.signature!.checksum = computed.checksum!;
  return { raw: JSON.stringify(payload), payload, eventId: computed.checksum!.toLowerCase() };
}

beforeEach(async () => {
  counter = 0;
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await ctxFor({ id: row!.id, name: row!.name, email: row!.email });
  today = getDateKeyInTimeZone(new Date(), TZ);
  gateway = new TestGateway('http://localhost:3000');
  setPaymentGatewayForTesting(gateway);
});

afterEach(() => {
  setPaymentGatewayForTesting(null);
});

afterAll(async () => {
  await closeDb();
});

describe('Wompi checkout, webhook and reconciliation', () => {
  it('starts checkout, confirms an approved webhook once (idempotent) and exposes the return status', async () => {
    const a = await makeMember();
    const b = await makeMember();
    const invoice = await makeInvoice(a.member.id, 10_000_000);

    const { transaction, checkoutUrl } = await startCheckout(a.ctx, invoice.id);
    expect(transaction).toMatchObject({
      invoiceId: invoice.id,
      memberId: a.member.id,
      amountCents: 10_000_000,
      currency: 'COP',
      status: 'created',
    });
    expect(transaction.reference).toMatch(/^WOM-/);
    expect(checkoutUrl).toContain('/api/wompi/mock-checkout');
    expect(checkoutUrl).toContain(`reference=${transaction.reference}`);
    expect(gateway.lastCheckoutRequest?.redirectUrl).toBe(
      `http://localhost:3000/payments/result?reference=${encodeURIComponent(transaction.reference)}`,
    );
    const [startAudit] = await db()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'wompi.checkout_start'));
    expect(startAudit?.entityId).toBe(transaction.id);

    // Approved webhook delivered through the public route.
    const event = signedEvent({
      reference: transaction.reference,
      transactionId: 'gw-approved-1',
      amountCents: 10_000_000,
    });
    const response = await webhookPOST(
      new Request('http://localhost:3000/api/wompi/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: event.raw,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, result: 'approved' });

    const [txRow] = await db()
      .select()
      .from(wompiTransactions)
      .where(eq(wompiTransactions.id, transaction.id));
    expect(txRow).toMatchObject({
      status: 'approved',
      wompiTransactionId: 'gw-approved-1',
      amountCents: 10_000_000,
    });
    expect(txRow?.paymentId).toBeTruthy();
    expect(txRow?.processedAt).toBeInstanceOf(Date);

    const [payment] = await db().select().from(payments);
    expect(payment).toMatchObject({
      id: txRow!.paymentId,
      invoiceId: invoice.id,
      memberId: a.member.id,
      method: 'wompi',
      status: 'confirmed',
      amountCents: 10_000_000,
      currency: 'COP',
      gateway: 'wompi',
      gatewayTransactionId: 'gw-approved-1',
      checkoutReference: transaction.reference,
      receiptNumber: 'REC-000001',
    });
    expect(payment?.paidAt).toBeInstanceOf(Date);
    const allocations = await db().select().from(paymentAllocations);
    expect(allocations).toHaveLength(1);
    expect(allocations[0]).toMatchObject({ invoiceId: invoice.id, amountCents: 10_000_000 });
    const invoiceView = await getInvoice(a.ctx, invoice.id);
    expect(invoiceView).toMatchObject({
      status: 'paid',
      balanceCents: 0,
      amountPaidCents: 10_000_000,
    });
    const summary = await getMemberAccountSummary(db(), adminCtx.organizationId, a.member.id);
    expect(summary).toEqual({ outstandingCents: 0, creditCents: 0, balanceCents: 0 });

    const receiptNotifications = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, adminCtx.organizationId),
          eq(notifications.eventKey, 'payment_receipt'),
        ),
      );
    expect(receiptNotifications).toHaveLength(1);
    expect(receiptNotifications[0]).toMatchObject({ category: 'billing', readAt: null });
    expect(receiptNotifications[0]!.data).toMatchObject({
      link: expect.stringMatching(/^\/payments\/.+\/receipt$/),
    });
    const receiptDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, receiptNotifications[0]!.id));
    expect(receiptDeliveries.map((row) => [row.channel, row.status]).sort()).toEqual([
      ['email', 'skipped'],
      ['in_app', 'sent'],
    ]);
    const actions = (await db().select().from(auditLogs)).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['wompi.payment_approved', 'payment.confirm']));

    const events = await db().select().from(paymentWebhookEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      provider: 'mock',
      eventId: event.eventId,
      signatureValid: true,
      processingResult: 'approved',
    });
    expect(events[0]?.processedAt).toBeInstanceOf(Date);

    // Exact replay is acknowledged as duplicate and never creates a second payment.
    const replay = await processWompiWebhook(event.raw, { gateway });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ received: true, duplicate: true, result: 'approved' });
    // Same status with a new timestamp (different checksum) is still idempotent at the ledger level.
    const reapproved = signedEvent({
      reference: transaction.reference,
      transactionId: 'gw-approved-1',
      amountCents: 10_000_000,
      timestamp: Math.floor(Date.now() / 1000) + 5,
    });
    const second = await processWompiWebhook(reapproved.raw, { gateway });
    expect(second.body.result).toBe('already_processed');
    expect(await db().select().from(payments)).toHaveLength(1);
    expect(
      await db().select().from(notifications).where(eq(notifications.eventKey, 'payment_receipt')),
    ).toHaveLength(1);
    expect(
      await db()
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.templateKey, 'payment_receipt')),
    ).toHaveLength(2);
    expect(await db().select().from(paymentAllocations)).toHaveLength(1);

    // Return page status is served from our ledger and scoped to the member.
    const returned = await getWompiReturnStatus(a.ctx, transaction.reference, 'gw-approved-1');
    expect(returned.transaction.status).toBe('approved');
    expect(returned.receiptNumber).toBe('REC-000001');
    expect(returned.invoiceId).toBe(invoice.id);
    await expect(getWompiReturnStatus(b.ctx, transaction.reference)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(startCheckout(a.ctx, invoice.id)).rejects.toBeInstanceOf(ConflictError);

    // Staff transaction and event listings.
    const listed = await listWompiTransactions(adminCtx, { status: 'approved' });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      reference: transaction.reference,
      memberName: `Socia Wompi 1`,
      invoiceNumber: invoiceView.number,
      receiptNumber: 'REC-000001',
    });
    expect(await listPaymentWebhookEvents(adminCtx)).toHaveLength(2);
    await expect(listWompiTransactions(a.ctx)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects forged/unknown webhooks, keeps declined transactions open and flags mismatches for review', async () => {
    const a = await makeMember();
    const invoice = await makeInvoice(a.member.id, 5_000_000);
    const { transaction } = await startCheckout(a.ctx, invoice.id);

    // Tampered amount with the original checksum → 401 and stored as invalid.
    const valid = signedEvent({
      reference: transaction.reference,
      transactionId: 'gw-dec-1',
      amountCents: 5_000_000,
    });
    const forgedPayload = JSON.parse(valid.raw) as WompiWebhookBody;
    (forgedPayload.data!.transaction as Record<string, unknown>).amount_in_cents = 1_000;
    const forged = await webhookPOST(
      new Request('http://localhost:3000/api/wompi/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(forgedPayload),
      }),
    );
    expect(forged.status).toBe(401);
    const invalidEvent = (await db().select().from(paymentWebhookEvents))[0];
    expect(invalidEvent).toMatchObject({ signatureValid: false });
    expect(invalidEvent?.processingResult).toContain('invalid_signature');
    expect((await db().select().from(payments)).length).toBe(0);

    const malformed = await webhookPOST(
      new Request('http://localhost:3000/api/wompi/webhook', { method: 'POST', body: '{bad json' }),
    );
    expect(malformed.status).toBe(401);

    // Declined keeps the invoice open with no payment.
    const declined = signedEvent({
      reference: transaction.reference,
      transactionId: 'gw-dec-1',
      status: 'DECLINED',
      amountCents: 5_000_000,
    });
    const declinedResult = await processWompiWebhook(declined.raw, { gateway });
    expect(declinedResult.body.result).toBe('declined');
    const [txRow] = await db()
      .select()
      .from(wompiTransactions)
      .where(eq(wompiTransactions.id, transaction.id));
    expect(txRow).toMatchObject({ status: 'declined', paymentId: null });
    expect(txRow?.statusMessage).toBeTruthy();
    let invoiceView = await getInvoice(a.ctx, invoice.id);
    expect(invoiceView).toMatchObject({ status: 'issued', balanceCents: 5_000_000 });
    expect(await db().select().from(payments)).toHaveLength(0);
    expect((await getWompiReturnStatus(a.ctx, transaction.reference)).transaction.status).toBe(
      'declined',
    );

    // A new checkout can be started after a decline; a pending event keeps it pending.
    const retryCheckout = await startCheckout(a.ctx, invoice.id);
    expect(retryCheckout.transaction.reference).not.toBe(transaction.reference);
    const pending = signedEvent({
      reference: retryCheckout.transaction.reference,
      transactionId: 'gw-pending-2',
      status: 'PENDING',
      amountCents: 5_000_000,
    });
    expect((await processWompiWebhook(pending.raw, { gateway })).body.result).toBe('pending');
    invoiceView = await getInvoice(a.ctx, invoice.id);
    expect(invoiceView.status).toBe('issued');

    // Unknown reference is acknowledged without touching the ledger.
    const unknown = signedEvent({
      reference: 'WOM-UNKNOWN-REF',
      transactionId: 'gw-unknown',
      amountCents: 100,
    });
    expect((await processWompiWebhook(unknown.raw, { gateway })).body.result).toBe(
      'unknown_reference',
    );

    // Approved amount mismatch → flagged for review, no payment applied.
    const invoice3 = await makeInvoice(a.member.id, 7_000_000);
    const checkout3 = await startCheckout(a.ctx, invoice3.id);
    const mismatch = signedEvent({
      reference: checkout3.transaction.reference,
      transactionId: 'gw-mismatch-1',
      amountCents: 6_000_000,
    });
    expect((await processWompiWebhook(mismatch.raw, { gateway })).body.result).toBe(
      'review:amount_mismatch',
    );
    const [flagged] = await db()
      .select()
      .from(wompiTransactions)
      .where(eq(wompiTransactions.id, checkout3.transaction.id));
    expect(flagged).toMatchObject({ status: 'approved', paymentId: null });
    expect(flagged?.statusMessage).toContain('revisión');
    expect((await getInvoice(a.ctx, invoice3.id)).balanceCents).toBe(7_000_000);
    expect(
      (await listWompiTransactions(adminCtx, { status: 'approved' })).items.some(
        (item) => item.id === checkout3.transaction.id && item.paymentId === null,
      ),
    ).toBe(true);

    // Members cannot resolve mismatches; finance/admin can, applying the amount and keeping the difference as balance.
    await expect(resolveWompiMismatch(a.ctx, checkout3.transaction.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const resolved = await resolveWompiMismatch(adminCtx, checkout3.transaction.id);
    expect(resolved.receiptNumber).toBe('REC-000001');
    const resolvedPayment = (await db().select().from(payments))[0]!;
    expect(resolvedPayment).toMatchObject({
      id: resolved.paymentId,
      method: 'wompi',
      status: 'confirmed',
      amountCents: 6_000_000,
      gateway: 'wompi',
      gatewayTransactionId: 'gw-mismatch-1',
    });
    expect(await getInvoice(a.ctx, invoice3.id)).toMatchObject({
      status: 'partially_paid',
      balanceCents: 1_000_000,
      amountPaidCents: 6_000_000,
    });
    const [resolvedTx] = await db()
      .select()
      .from(wompiTransactions)
      .where(eq(wompiTransactions.id, checkout3.transaction.id));
    expect(resolvedTx?.paymentId).toBe(resolved.paymentId);
    await expect(resolveWompiMismatch(adminCtx, checkout3.transaction.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const actions = (await db().select().from(auditLogs)).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['wompi.mismatch', 'wompi.mismatch_resolved']));

    // Currency mismatch is flagged too.
    const invoice4 = await makeInvoice(a.member.id, 1_000_000);
    const checkout4 = await startCheckout(a.ctx, invoice4.id);
    const currencyMismatch = signedEvent({
      reference: checkout4.transaction.reference,
      transactionId: 'gw-usd-1',
      amountCents: 1_000_000,
      currency: 'USD',
    });
    expect((await processWompiWebhook(currencyMismatch.raw, { gateway })).body.result).toBe(
      'review:currency_mismatch',
    );
    expect(await getInvoice(a.ctx, invoice4.id)).toMatchObject({
      status: 'issued',
      balanceCents: 1_000_000,
    });
  });

  it('reconciles missed webhooks, handles concurrent deliveries once, and disables checkout without gateway config', async () => {
    const a = await makeMember();
    expect(jobHandlers['wompi.reconcile']).toBeTruthy();

    // Missed webhook: pending event, then the reconciliation job fetches the approved transaction.
    const invoice = await makeInvoice(a.member.id, 4_000_000);
    const checkout = await startCheckout(a.ctx, invoice.id);
    const pending = signedEvent({
      reference: checkout.transaction.reference,
      transactionId: 'gw-pending-9',
      status: 'PENDING',
      amountCents: 4_000_000,
    });
    await processWompiWebhook(pending.raw, { gateway });
    gateway.fetched = {
      id: 'gw-pending-9',
      reference: checkout.transaction.reference,
      statusRaw: 'APPROVED',
      status: 'approved',
      amountCents: 4_000_000,
      currency: 'COP',
      payload: { source: 'reconcile-test' },
    };
    const reconciled = await reconcilePendingWompiTransactions(adminCtx.organizationId, {
      olderThanMinutes: 0,
      now: new Date(Date.now() + 60_000),
      gateway,
    });
    expect(reconciled).toMatchObject({ checked: 1, approved: 1, errors: 0 });
    expect(await getInvoice(a.ctx, invoice.id)).toMatchObject({ status: 'paid', balanceCents: 0 });
    const again = await reconcilePendingWompiTransactions(adminCtx.organizationId, {
      olderThanMinutes: 0,
      now: new Date(Date.now() + 120_000),
      gateway,
    });
    expect(again.checked).toBe(0);

    // Manual staff retry of a pending transaction.
    const invoice2 = await makeInvoice(a.member.id, 2_000_000);
    const checkout2 = await startCheckout(a.ctx, invoice2.id);
    const pending2 = signedEvent({
      reference: checkout2.transaction.reference,
      transactionId: 'gw-pending-10',
      status: 'PENDING',
      amountCents: 2_000_000,
    });
    await processWompiWebhook(pending2.raw, { gateway });
    gateway.fetched = {
      id: 'gw-pending-10',
      reference: checkout2.transaction.reference,
      statusRaw: 'APPROVED',
      status: 'approved',
      amountCents: 2_000_000,
      currency: 'COP',
      payload: {},
    };
    await expect(retryWompiTransaction(a.ctx, checkout2.transaction.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const retried = await retryWompiTransaction(adminCtx, checkout2.transaction.id);
    expect(retried.status).toBe('approved');
    expect(await getInvoice(a.ctx, invoice2.id)).toMatchObject({ status: 'paid', balanceCents: 0 });

    // Concurrent deliveries of the same approved webhook create exactly one payment.
    gateway.fetched = null;
    const invoice3 = await makeInvoice(a.member.id, 3_000_000);
    const checkout3 = await startCheckout(a.ctx, invoice3.id);
    const approved = signedEvent({
      reference: checkout3.transaction.reference,
      transactionId: 'gw-concurrent-1',
      amountCents: 3_000_000,
      timestamp: Math.floor(Date.now() / 1000) + 30,
    });
    const [first, second] = await Promise.all([
      processWompiWebhook(approved.raw, { gateway }),
      processWompiWebhook(approved.raw, { gateway }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const invoice3Payments = await db()
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, invoice3.id));
    expect(invoice3Payments).toHaveLength(1);
    expect(invoice3Payments[0]?.method).toBe('wompi');
    expect(await getInvoice(a.ctx, invoice3.id)).toMatchObject({ status: 'paid', balanceCents: 0 });
    const receiptCount = await db()
      .select({ value: count() })
      .from(payments)
      .where(eq(payments.method, 'wompi'));
    expect(Number(receiptCount[0]?.value)).toBe(3);

    // Gateway disabled: checkout is refused, the app keeps working with manual payments.
    delete process.env.PAYMENT_GATEWAY;
    delete process.env.WOMPI_PUBLIC_KEY;
    delete process.env.WOMPI_INTEGRITY_SECRET;
    delete process.env.WOMPI_EVENTS_SECRET;
    resetServerEnvCache();
    setPaymentGatewayForTesting(null);
    expect(isPaymentGatewayConfigured()).toBe(false);
    expect(getPaymentGateway().provider).toBe('disabled');
    const invoice4 = await makeInvoice(a.member.id, 1_500_000);
    await expect(startCheckout(a.ctx, invoice4.id)).rejects.toBeInstanceOf(ServiceUnavailableError);
    const cash = await recordPayment(adminCtx, {
      invoiceId: invoice4.id,
      amountCents: 1_500_000,
      method: 'cash',
    });
    expect(cash.payment.status).toBe('confirmed');
    expect(await getInvoice(a.ctx, invoice4.id)).toMatchObject({ status: 'paid', balanceCents: 0 });
  });
});
