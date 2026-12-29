import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET as openapiGET } from '@/app/api/v1/openapi.json/route';
import { GET as listPlansGET, POST as createPlanPOST } from '@/app/api/v1/membership-plans/route';
import { POST as createDiscountPOST } from '@/app/api/v1/discounts/route';
import {
  GET as listSubscriptionsGET,
  POST as createSubscriptionPOST,
} from '@/app/api/v1/subscriptions/route';
import { POST as attachDiscountPOST } from '@/app/api/v1/subscriptions/[id]/discounts/route';
import { POST as runBillingPOST } from '@/app/api/v1/billing/run/route';
import { GET as previewGET } from '@/app/api/v1/billing/preview/route';
import { GET as listInvoicesGET, POST as createInvoicePOST } from '@/app/api/v1/invoices/route';
import { GET as getInvoiceGET } from '@/app/api/v1/invoices/[id]/route';
import {
  GET as getInvoicePaymentsGET,
  POST as recordInvoicePaymentPOST,
} from '@/app/api/v1/invoices/[id]/payments/route';
import { POST as voidInvoicePOST } from '@/app/api/v1/invoices/[id]/void/route';
import { GET as listPaymentsGET } from '@/app/api/v1/payments/route';
import { GET as getPaymentGET } from '@/app/api/v1/payments/[id]/route';
import { POST as confirmPaymentPOST } from '@/app/api/v1/payments/[id]/confirm/route';
import { POST as voidPaymentPOST } from '@/app/api/v1/payments/[id]/void/route';
import { GET as memberStatementGET } from '@/app/api/v1/members/[id]/statement/route';
import { GET as invoicePdfGET } from '@/app/api/documents/invoices/[id]/route';
import { GET as receiptPdfGET } from '@/app/api/documents/payments/[id]/receipt/route';
import { GET as statementPdfGET } from '@/app/api/documents/members/[id]/statement/route';
import { members, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { createMember } from '@/modules/members/service';
import { buildOrgContext } from '@/modules/organizations/context';
import { assignRole, createUser, resetAndSeed, seedAdminCredentials, signInAs } from './helpers';

const BASE = 'http://localhost:3000';
const db = () => getDb();
/** Billing dates are calendar days in the club timezone; use today so invoices are not overdue. */
const todayDate = getDateKeyInTimeZone(new Date(), 'America/Bogota');

function jsonRequest(path: string, options: { cookie: string; method?: string; body?: unknown }) {
  return new Request(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      cookie: options.cookie,
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

function withParams<T>(params: T) {
  return { params: Promise.resolve(params) } as never;
}

let financeCookie: string;
let frontDeskCookie: string;
let memberCookie: string;
let otherMemberCookie: string;
let adminCtx: Awaited<ReturnType<typeof buildOrgContext>>;

let planId: string;
let discountId: string;
let subscriptionId: string;
let memberId: string;
let invoiceId: string;
let invoiceNumber: string;
let cashPaymentId: string;
let cashReceiptNumber: string;

beforeAll(async () => {
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [adminRow] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await buildOrgContext({
    user: { id: adminRow!.id, name: adminRow!.name, email: adminRow!.email },
    session: { id: 'session-billing-api' },
  });
  const financeUser = await createUser({ name: 'Finanzas API', email: 'finance.api@club.test' });
  await assignRole(financeUser.id, adminCtx.organizationId, 'finance');
  financeCookie = (await signInAs('finance.api@club.test', 'TestPass123!')).cookie;

  const frontDeskUser = await createUser({
    name: 'Recepción API',
    email: 'frontdesk.api@club.test',
  });
  await assignRole(frontDeskUser.id, adminCtx.organizationId, 'front_desk');
  frontDeskCookie = (await signInAs('frontdesk.api@club.test', 'TestPass123!')).cookie;

  async function memberAccount(firstName: string, lastName: string, email: string) {
    const user = await createUser({ name: `${firstName} ${lastName}`, email });
    await assignRole(user.id, adminCtx.organizationId, 'member');
    const member = await createMember(adminCtx, {
      firstName,
      lastName,
      birthDate: '1991-02-03',
      email,
      documentNumber: `API-${firstName}`,
    });
    await db().update(members).set({ userId: user.id }).where(eq(members.id, member.id));
    return { member, cookie: (await signInAs(email, 'TestPass123!')).cookie };
  }

  const ana = await memberAccount('Ana', 'Api', 'ana.api@club.test');
  memberId = ana.member.id;
  memberCookie = ana.cookie;
  const beto = await memberAccount('Beto', 'Otro', 'beto.api@club.test');
  otherMemberCookie = beto.cookie;
});

afterAll(async () => {
  await closeDb();
});

describe('billing API contract', () => {
  it('documents billing routes in the OpenAPI contract', async () => {
    const response = openapiGET();
    const doc = await response.json();
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/membership-plans',
        '/api/v1/discounts',
        '/api/v1/subscriptions',
        '/api/v1/invoices',
        '/api/v1/invoices/{id}/payments',
        '/api/v1/payments',
        '/api/v1/billing/run',
        '/api/v1/members/{id}/statement',
      ]),
    );
    expect(doc.paths['/api/v1/membership-plans'].post.responses['201']).toBeTruthy();
    expect(doc.components.schemas.Invoice).toBeTruthy();
  });

  it('enforces permissions for plans, discounts and subscriptions over HTTP', async () => {
    // Front desk cannot create plans or discounts (403 envelope).
    const deniedPlan = await createPlanPOST(
      jsonRequest('/api/v1/membership-plans', {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { name: 'No permitido', priceCents: 1000, billingPeriod: 'monthly' },
      }),
    );
    expect(deniedPlan.status).toBe(403);
    expect((await deniedPlan.json()).error.code).toBe('FORBIDDEN');

    // Finance creates the plan.
    const planResponse = await createPlanPOST(
      jsonRequest('/api/v1/membership-plans', {
        cookie: financeCookie,
        method: 'POST',
        body: {
          name: 'Adulto API',
          priceCents: 18_000_000,
          billingPeriod: 'monthly',
          joiningFeeCents: 0,
        },
      }),
    );
    expect(planResponse.status).toBe(201);
    planId = (await planResponse.json()).data.plan.id;

    // Validation errors use the 422 envelope.
    const invalidPlan = await createPlanPOST(
      jsonRequest('/api/v1/membership-plans', {
        cookie: financeCookie,
        method: 'POST',
        body: { name: 'X', priceCents: -5, billingPeriod: 'weekly' },
      }),
    );
    expect(invalidPlan.status).toBe(422);
    expect((await invalidPlan.json()).error.code).toBe('VALIDATION_ERROR');

    // Plan list is public to any authenticated role with plans:view (member sees active only).
    const memberPlans = await listPlansGET(
      jsonRequest('/api/v1/membership-plans', { cookie: memberCookie }),
    );
    expect(memberPlans.status).toBe(200);
    expect((await memberPlans.json()).data.items.map((p: { id: string }) => p.id)).toContain(
      planId,
    );

    const discountResponse = await createDiscountPOST(
      jsonRequest('/api/v1/discounts', {
        cookie: financeCookie,
        method: 'POST',
        body: {
          name: 'Beca 50% API',
          reason: 'Beca de prueba',
          type: 'percentage',
          value: 5_000,
          scope: 'membership_plan',
          planId,
          category: 'scholarship',
        },
      }),
    );
    expect(discountResponse.status).toBe(201);
    discountId = (await discountResponse.json()).data.discount.id;

    // Front desk assigns the subscription.
    const subscriptionResponse = await createSubscriptionPOST(
      jsonRequest('/api/v1/subscriptions', {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { memberId, planId, startDate: todayDate },
      }),
    );
    expect(subscriptionResponse.status).toBe(201);
    subscriptionId = (await subscriptionResponse.json()).data.subscription.id;

    const attached = await attachDiscountPOST(
      jsonRequest(`/api/v1/subscriptions/${subscriptionId}/discounts`, {
        cookie: financeCookie,
        method: 'POST',
        body: { discountId },
      }),
      withParams({ id: subscriptionId }),
    );
    expect(attached.status).toBe(201);
    expect((await attached.json()).data.subscription.discounts).toHaveLength(1);

    // Subscriptions list is scoped: the other member sees nothing.
    const otherList = await listSubscriptionsGET(
      jsonRequest('/api/v1/subscriptions', { cookie: otherMemberCookie }),
    );
    expect(otherList.status).toBe(200);
    expect((await otherList.json()).data.items).toHaveLength(0);
  });

  it('runs billing and returns scoped invoices, then records and reconciles payments', async () => {
    const preview = await previewGET(
      jsonRequest(`/api/v1/billing/preview?asOfDate=${todayDate}`, { cookie: financeCookie }),
    );
    expect(preview.status).toBe(200);
    expect((await preview.json()).data.preview.estimatedTotalCents).toBe(9_000_000);

    // Front desk cannot run billing.
    const deniedRun = await runBillingPOST(
      jsonRequest('/api/v1/billing/run', {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { asOfDate: todayDate },
      }),
    );
    expect(deniedRun.status).toBe(403);

    const runResponse = await runBillingPOST(
      jsonRequest('/api/v1/billing/run', {
        cookie: financeCookie,
        method: 'POST',
        body: { asOfDate: todayDate },
      }),
    );
    expect(runResponse.status).toBe(201);
    const run = (await runResponse.json()).data.run;
    expect(run.invoicesCreatedCount).toBe(1);
    expect(run.totalBilledCents).toBe(9_000_000);
    invoiceId = run.result.invoicesCreated[0].invoiceId;
    invoiceNumber = run.result.invoicesCreated[0].number;

    // Front desk (invoices:view) can find the invoice; the member sees only their own.
    const deskInvoices = await listInvoicesGET(
      jsonRequest(`/api/v1/invoices?q=${invoiceNumber}`, { cookie: frontDeskCookie }),
    );
    expect(deskInvoices.status).toBe(200);
    expect((await deskInvoices.json()).data.items).toHaveLength(1);

    const ownInvoices = await listInvoicesGET(
      jsonRequest('/api/v1/invoices', { cookie: memberCookie }),
    );
    expect(ownInvoices.status).toBe(200);
    expect((await ownInvoices.json()).data.items.map((i: { id: string }) => i.id)).toEqual([
      invoiceId,
    ]);

    const otherInvoices = await listInvoicesGET(
      jsonRequest('/api/v1/invoices', { cookie: otherMemberCookie }),
    );
    expect((await otherInvoices.json()).data.items).toHaveLength(0);
    const otherGet = await getInvoiceGET(
      jsonRequest(`/api/v1/invoices/${invoiceId}`, { cookie: otherMemberCookie }),
      withParams({ id: invoiceId }),
    );
    expect(otherGet.status).toBe(404);

    // Front desk records a partial cash payment.
    const badTransfer = await recordInvoicePaymentPOST(
      jsonRequest(`/api/v1/invoices/${invoiceId}/payments`, {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { amountCents: 1_000_000, method: 'bank_transfer' },
      }),
      withParams({ id: invoiceId }),
    );
    expect(badTransfer.status).toBe(422);

    const partial = await recordInvoicePaymentPOST(
      jsonRequest(`/api/v1/invoices/${invoiceId}/payments`, {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { amountCents: 5_000_000, method: 'cash' },
      }),
      withParams({ id: invoiceId }),
    );
    expect(partial.status).toBe(201);
    const partialBody = (await partial.json()).data.payment;
    cashPaymentId = partialBody.payment.id;
    cashReceiptNumber = partialBody.payment.receiptNumber;
    expect(cashReceiptNumber).toBe('REC-000001');
    expect(partialBody.allocations).toHaveLength(1);

    // Member reads the updated invoice and the payment.
    const invoiceView = await getInvoiceGET(
      jsonRequest(`/api/v1/invoices/${invoiceId}`, { cookie: memberCookie }),
      withParams({ id: invoiceId }),
    );
    const invoiceBody = (await invoiceView.json()).data.invoice;
    expect(invoiceBody).toMatchObject({
      number: invoiceNumber,
      status: 'partially_paid',
      totalCents: 9_000_000,
      balanceCents: 4_000_000,
      amountPaidCents: 5_000_000,
    });
    expect(invoiceBody.lines).toHaveLength(1);
    expect(invoiceBody.lines[0]).toMatchObject({
      unitAmountCents: 18_000_000,
      discountCents: 9_000_000,
      lineTotalCents: 9_000_000,
    });

    const paymentGet = await getPaymentGET(
      jsonRequest(`/api/v1/payments/${cashPaymentId}`, { cookie: memberCookie }),
      withParams({ id: cashPaymentId }),
    );
    expect(paymentGet.status).toBe(200);
    expect((await paymentGet.json()).data.payment.payment.receiptNumber).toBe(cashReceiptNumber);
    const otherPayment = await getPaymentGET(
      jsonRequest(`/api/v1/payments/${cashPaymentId}`, { cookie: otherMemberCookie }),
      withParams({ id: cashPaymentId }),
    );
    expect(otherPayment.status).toBe(404);

    const invoicePayments = await getInvoicePaymentsGET(
      jsonRequest(`/api/v1/invoices/${invoiceId}/payments`, { cookie: memberCookie }),
      withParams({ id: invoiceId }),
    );
    expect(invoicePayments.status).toBe(200);
    expect((await invoicePayments.json()).data.items).toHaveLength(1);

    // A pending transfer, front desk cannot confirm, finance can.
    const transfer = await recordInvoicePaymentPOST(
      jsonRequest(`/api/v1/invoices/${invoiceId}/payments`, {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { amountCents: 4_000_000, method: 'bank_transfer', reference: 'TRX-API-1' },
      }),
      withParams({ id: invoiceId }),
    );
    expect(transfer.status).toBe(201);
    const transferId = (await transfer.json()).data.payment.payment.id;
    const deniedConfirm = await confirmPaymentPOST(
      jsonRequest(`/api/v1/payments/${transferId}/confirm`, {
        cookie: frontDeskCookie,
        method: 'POST',
      }),
      withParams({ id: transferId }),
    );
    expect(deniedConfirm.status).toBe(403);
    const confirmed = await confirmPaymentPOST(
      jsonRequest(`/api/v1/payments/${transferId}/confirm`, {
        cookie: financeCookie,
        method: 'POST',
      }),
      withParams({ id: transferId }),
    );
    expect(confirmed.status).toBe(200);
    const confirmedBody = (await confirmed.json()).data.payment;
    expect(confirmedBody.payment.receiptNumber).toBe('REC-000002');
    expect(confirmedBody.allocations[0].amountCents).toBe(4_000_000);

    // Invoice is paid; voiding it now conflicts (allocations exist).
    const paid = await getInvoiceGET(
      jsonRequest(`/api/v1/invoices/${invoiceId}`, { cookie: financeCookie }),
      withParams({ id: invoiceId }),
    );
    expect((await paid.json()).data.invoice).toMatchObject({ status: 'paid', balanceCents: 0 });

    const voidAttempt = await voidInvoicePOST(
      jsonRequest(`/api/v1/invoices/${invoiceId}/void`, {
        cookie: financeCookie,
        method: 'POST',
        body: { reason: 'Intento con pagos' },
      }),
      withParams({ id: invoiceId }),
    );
    expect(voidAttempt.status).toBe(409);

    // Voiding the confirmed transfer reverts the invoice balance and requires a reason.
    const voidNoReason = await voidPaymentPOST(
      jsonRequest(`/api/v1/payments/${transferId}/void`, {
        cookie: financeCookie,
        method: 'POST',
        body: {},
      }),
      withParams({ id: transferId }),
    );
    expect(voidNoReason.status).toBe(422);
    const voidedPayment = await voidPaymentPOST(
      jsonRequest(`/api/v1/payments/${transferId}/void`, {
        cookie: financeCookie,
        method: 'POST',
        body: { reason: 'Transferencia devuelta' },
      }),
      withParams({ id: transferId }),
    );
    expect(voidedPayment.status).toBe(200);
    const reverted = await getInvoiceGET(
      jsonRequest(`/api/v1/invoices/${invoiceId}`, { cookie: financeCookie }),
      withParams({ id: invoiceId }),
    );
    expect((await reverted.json()).data.invoice).toMatchObject({
      status: 'partially_paid',
      balanceCents: 4_000_000,
    });

    // Finance voids the remaining invoice? Not allowed while cash allocation exists — expected conflict.
    const voidInvoiceWithCash = await voidInvoicePOST(
      jsonRequest(`/api/v1/invoices/${invoiceId}/void`, {
        cookie: financeCookie,
        method: 'POST',
        body: { reason: 'Con pago en efectivo' },
      }),
      withParams({ id: invoiceId }),
    );
    expect(voidInvoiceWithCash.status).toBe(409);

    // Payments list is scoped for members.
    const ownPayments = await listPaymentsGET(
      jsonRequest('/api/v1/payments', { cookie: memberCookie }),
    );
    expect(ownPayments.status).toBe(200);
    expect((await ownPayments.json()).data.items).toHaveLength(2);
    const otherPayments = await listPaymentsGET(
      jsonRequest('/api/v1/payments', { cookie: otherMemberCookie }),
    );
    expect((await otherPayments.json()).data.items).toHaveLength(0);
  });

  it('serves statements and PDF documents with scope checks', async () => {
    // Statement JSON: own scope allowed, other member 404, front desk 403 (no members:view_billing).
    const ownStatement = await memberStatementGET(
      jsonRequest(`/api/v1/members/${memberId}/statement`, { cookie: memberCookie }),
      withParams({ id: memberId }),
    );
    expect(ownStatement.status).toBe(200);
    const statement = (await ownStatement.json()).data.statement;
    expect(statement.summary).toMatchObject({ outstandingCents: 4_000_000, creditCents: 0 });
    expect(statement.invoices).toHaveLength(1);
    expect(statement.payments).toHaveLength(2);

    const otherStatement = await memberStatementGET(
      jsonRequest(`/api/v1/members/${memberId}/statement`, { cookie: otherMemberCookie }),
      withParams({ id: memberId }),
    );
    expect(otherStatement.status).toBe(404);
    const frontDeskStatement = await memberStatementGET(
      jsonRequest(`/api/v1/members/${memberId}/statement`, { cookie: frontDeskCookie }),
      withParams({ id: memberId }),
    );
    expect(frontDeskStatement.status).toBe(403);

    // PDF documents: member can download own invoice/receipt/statement; another member gets 404.
    const invoicePdf = await invoicePdfGET(
      new Request(`${BASE}/api/documents/invoices/${invoiceId}`, {
        headers: { cookie: memberCookie },
      }),
      withParams({ id: invoiceId }),
    );
    expect(invoicePdf.status).toBe(200);
    expect(invoicePdf.headers.get('content-type')).toBe('application/pdf');
    expect(invoicePdf.headers.get('content-disposition')).toContain(`factura-${invoiceNumber}.pdf`);
    const invoiceBytes = new Uint8Array(await invoicePdf.arrayBuffer());
    expect(new TextDecoder().decode(invoiceBytes.slice(0, 5))).toBe('%PDF-');
    expect(invoiceBytes.byteLength).toBeGreaterThan(1000);

    const otherInvoicePdf = await invoicePdfGET(
      new Request(`${BASE}/api/documents/invoices/${invoiceId}`, {
        headers: { cookie: otherMemberCookie },
      }),
      withParams({ id: invoiceId }),
    );
    expect(otherInvoicePdf.status).toBe(404);
    expect(otherInvoicePdf.headers.get('content-type')).toContain('application/json');

    const receiptPdf = await receiptPdfGET(
      new Request(`${BASE}/api/documents/payments/${cashPaymentId}/receipt`, {
        headers: { cookie: memberCookie },
      }),
      withParams({ id: cashPaymentId }),
    );
    expect(receiptPdf.status).toBe(200);
    expect(receiptPdf.headers.get('content-disposition')).toContain(
      `recibo-${cashReceiptNumber}.pdf`,
    );
    expect(
      new TextDecoder().decode(new Uint8Array(await receiptPdf.arrayBuffer()).slice(0, 5)),
    ).toBe('%PDF-');

    const statementPdf = await statementPdfGET(
      new Request(`${BASE}/api/documents/members/${memberId}/statement`, {
        headers: { cookie: memberCookie },
      }),
      withParams({ id: memberId }),
    );
    expect(statementPdf.status).toBe(200);
    expect(statementPdf.headers.get('content-type')).toBe('application/pdf');
    expect(
      new TextDecoder().decode(new Uint8Array(await statementPdf.arrayBuffer()).slice(0, 5)),
    ).toBe('%PDF-');

    const otherReceiptPdf = await receiptPdfGET(
      new Request(`${BASE}/api/documents/payments/${cashPaymentId}/receipt`, {
        headers: { cookie: otherMemberCookie },
      }),
      withParams({ id: cashPaymentId }),
    );
    expect(otherReceiptPdf.status).toBe(404);

    // Sanity: creating a draft invoice over HTTP requires invoices:manage.
    const denied = await createInvoicePOST(
      jsonRequest('/api/v1/invoices', {
        cookie: frontDeskCookie,
        method: 'POST',
        body: { memberId },
      }),
    );
    expect(denied.status).toBe(403);
  });
});
