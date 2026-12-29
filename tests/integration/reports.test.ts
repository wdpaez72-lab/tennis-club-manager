import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET as expensesReportRoute } from '@/app/api/v1/reports/expenses/route';
import { GET as exportRoute } from '@/app/api/v1/reports/export/route';
import { GET as incomeReportRoute } from '@/app/api/v1/reports/income/route';
import { GET as receivablesReportRoute } from '@/app/api/v1/reports/receivables/route';
import { GET as summaryRoute } from '@/app/api/v1/reports/summary/route';
import { GET as summaryPdfRoute } from '@/app/api/v1/reports/summary.pdf/route';
import { expenses as expensesTable, members, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { createCharge } from '@/modules/finance/charges';
import {
  computeWompiEventChecksum,
  MOCK_EVENTS_SECRET,
  MockGateway,
  setPaymentGatewayForTesting,
  type WompiWebhookBody,
} from '@/modules/finance/gateways';
import { createInvoice, getInvoice } from '@/modules/finance/invoices';
import { confirmPayment, recordPayment } from '@/modules/finance/payments';
import { processWompiWebhook, startCheckout } from '@/modules/finance/wompi';
import { createExpense } from '@/modules/expenses/service';
import { createMember } from '@/modules/members/service';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import {
  buildExpensesCsv,
  buildInvoicesCsv,
  buildPaymentsCsv,
  buildReceivablesCsv,
} from '@/modules/reports/csv';
import {
  agingBucketFor,
  getExpensesReport,
  getFinancialSummary,
  getIncomeReport,
  getReceivablesReport,
} from '@/modules/reports/service';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
  signInAs,
} from './helpers';

const db = () => getDb();
const BASE = 'http://localhost:3000';
const TZ = 'America/Bogota';

type TestUser = { id: string; name: string; email: string };

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: `session-reports-${user.id}` } });
}

let adminContext: OrgContext | null = null;
let today: string;
let day: (offset: number) => string;
let financeCtx: OrgContext;
let managerCtx: OrgContext;
let frontDeskCtx: OrgContext;
let coachCtx: OrgContext;
let memberCtx: OrgContext;
let gateway: MockGateway;

// Scenario ledger (all amounts in integer minor units).
let ids: {
  invA1: string;
  invA2: string;
  invA3: string;
  invA4: string;
  invA5: string;
  invB1: string;
  invD1: string;
  invOld: string;
};

async function makeUser(email: string, name: string, role: string): Promise<OrgContext> {
  const user = await createUser({ name, email });
  await assignRole(user.id, (await getAdmin()).organizationId, role);
  return ctxFor({ id: user.id, name: user.name, email: user.email });
}

async function getAdmin(): Promise<OrgContext> {
  if (adminContext) return adminContext;
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminContext = await ctxFor({ id: row!.id, name: row!.name, email: row!.email });
  return adminContext;
}

async function makeMember(ctx: OrgContext, firstName: string, lastName: string, n: number) {
  return createMember(ctx, {
    firstName,
    lastName,
    birthDate: '1990-05-15',
    email: `socio.${n}@club.test`,
    documentNumber: `REP-${n}-${Date.now()}`,
  });
}

async function invoiceFor(
  memberId: string,
  charges: Array<{
    type:
      | 'membership'
      | 'class_tuition'
      | 'private_lesson'
      | 'facility_fee'
      | 'one_off'
      | 'registration';
    amountCents: number;
    discountCents?: number;
    dueDate: string;
    description: string;
  }>,
  options: { issueDate: string; dueDate: string },
) {
  const created = [];
  for (const charge of charges) {
    created.push(
      await createCharge(await getAdmin(), {
        memberId,
        type: charge.type,
        description: charge.description,
        amountCents: charge.amountCents,
        discountCents: charge.discountCents,
        dueDate: charge.dueDate,
      }),
    );
  }
  return createInvoice(await getAdmin(), {
    memberId,
    chargeIds: created.map((charge) => charge.id),
    issueDate: options.issueDate,
    dueDate: options.dueDate,
  });
}

beforeEach(async () => {
  adminContext = null;
  await resetAndSeed();
  today = getDateKeyInTimeZone(new Date(), TZ);
  day = (offset: number) => addDaysToDateOnly(today, offset);
  financeCtx = await makeUser('finance.reports@club.test', 'Fi Reportes', 'finance');
  managerCtx = await makeUser('manager.reports@club.test', 'Ge Reportes', 'club_manager');
  frontDeskCtx = await makeUser('frontdesk.reports@club.test', 'Re Reportes', 'front_desk');
  coachCtx = await makeUser('coach.reports@club.test', 'Co Reportes', 'coach');
  memberCtx = await makeUser('member.reports@club.test', 'Mi Reportes', 'member');

  gateway = new MockGateway(BASE);
  setPaymentGatewayForTesting(gateway);
  const admin = await getAdmin();

  const ana = await makeMember(admin, 'Ana', 'Pérez', 1);
  const bruno = await makeMember(admin, 'Bruno', 'Gómez', 2);
  const carla = await makeMember(admin, 'Carla', 'Díaz', 3);
  const diego = await makeMember(admin, 'Diego', 'Mora', 4);

  // --- Member A: invoiced 130k, paid with cash 80k + transfer 20k + Wompi 30k ---
  const invA1 = await invoiceFor(
    ana.id,
    [
      {
        type: 'membership',
        amountCents: 100_000,
        dueDate: today,
        description: 'Mensualidad',
      },
      {
        type: 'class_tuition',
        amountCents: 30_000,
        dueDate: today,
        description: 'Clase grupal',
      },
    ],
    { issueDate: today, dueDate: day(15) },
  );
  ids = {
    invA1: invA1.id,
    invA2: '',
    invA3: '',
    invA4: '',
    invA5: '',
    invB1: '',
    invD1: '',
    invOld: '',
  };

  const invA2 = await invoiceFor(
    ana.id,
    [{ type: 'one_off', amountCents: 50_000, dueDate: day(-5), description: 'Torneo interno' }],
    { issueDate: day(-20), dueDate: day(-5) },
  );
  const invA3 = await invoiceFor(
    ana.id,
    [{ type: 'one_off', amountCents: 40_000, dueDate: day(10), description: 'Alquiler de cancha' }],
    { issueDate: today, dueDate: day(10) },
  );
  const invA4 = await invoiceFor(
    ana.id,
    [{ type: 'one_off', amountCents: 25_000, dueDate: day(-45), description: 'Implementos' }],
    { issueDate: day(-50), dueDate: day(-45) },
  );
  const invA5 = await invoiceFor(
    ana.id,
    [{ type: 'one_off', amountCents: 15_000, dueDate: day(-75), description: 'Cafetería' }],
    { issueDate: day(-80), dueDate: day(-75) },
  );

  await recordPayment(admin, {
    invoiceId: invA1.id,
    amountCents: 80_000,
    method: 'cash',
    reference: 'CAJA-001',
  });
  const transferA = await recordPayment(admin, {
    invoiceId: invA1.id,
    amountCents: 20_000,
    method: 'bank_transfer',
    reference: 'TRF-001',
  });
  expect(transferA.payment.status).toBe('pending');
  await confirmPayment(admin, transferA.payment.id);

  // Link Ana's member record to a portal user so she can start a Wompi checkout.
  const anaUser = await createUser({ name: 'Ana Pérez', email: 'ana.portal@club.test' });
  await assignRole(anaUser.id, admin.organizationId, 'member');
  await db().update(members).set({ userId: anaUser.id }).where(eq(members.id, ana.id));
  const anaCtx = await ctxFor({ id: anaUser.id, name: anaUser.name, email: anaUser.email });
  const checkout = await startCheckout(anaCtx, invA1.id);
  expect(checkout.transaction.amountCents).toBe(30_000);
  const payload: WompiWebhookBody = {
    event: 'transaction.updated',
    data: {
      transaction: {
        id: 'gw-report-1',
        reference: checkout.transaction.reference,
        status: 'APPROVED',
        amount_in_cents: 30_000,
        currency: 'COP',
        status_message: 'Aprobada',
      },
    },
    environment: 'test',
    signature: {
      properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
      checksum: '',
    },
    timestamp: Math.floor(Date.now() / 1000),
    sent_at: new Date().toISOString(),
  };
  payload.signature!.checksum = computeWompiEventChecksum(payload, MOCK_EVENTS_SECRET).checksum!;
  const webhook = await processWompiWebhook(JSON.stringify(payload), { gateway });
  expect(webhook.status).toBe(200);
  expect(webhook.body.result).toBe('approved');
  expect(await getInvoice(admin, invA1.id)).toMatchObject({ status: 'paid', balanceCents: 0 });

  // --- Member B: 60k transfer payment confirmed as account credit, auto-applied to a new 20k invoice ---
  const creditPayment = await recordPayment(admin, {
    memberId: bruno.id,
    amountCents: 60_000,
    method: 'bank_transfer',
    reference: 'TRF-CREDITO',
  });
  await confirmPayment(admin, creditPayment.payment.id);
  const invB1 = await invoiceFor(
    bruno.id,
    [{ type: 'one_off', amountCents: 20_000, dueDate: day(5), description: 'Inscripción torneo' }],
    { issueDate: today, dueDate: day(5) },
  );
  expect(await getInvoice(admin, invB1.id)).toMatchObject({ status: 'paid', balanceCents: 0 });

  // --- Member D: discounted invoice (50k with a 5k discount) issued today and still open ---
  const invD1 = await invoiceFor(
    diego.id,
    [
      {
        type: 'one_off',
        amountCents: 50_000,
        discountCents: 5_000,
        dueDate: day(20),
        description: 'Camiseta con descuento',
      },
    ],
    { issueDate: today, dueDate: day(20) },
  );
  expect(await getInvoice(admin, invD1.id)).toMatchObject({
    status: 'issued',
    subtotalCents: 50_000,
    discountCents: 5_000,
    totalCents: 45_000,
    balanceCents: 45_000,
  });

  // --- Member C: invoice issued 40 days ago (outside the 30-day range) paid in cash today ---
  const invOld = await invoiceFor(
    carla.id,
    [{ type: 'one_off', amountCents: 70_000, dueDate: day(-25), description: 'Servicio antiguo' }],
    { issueDate: day(-40), dueDate: day(-25) },
  );
  await recordPayment(admin, {
    invoiceId: invOld.id,
    amountCents: 70_000,
    method: 'cash',
    reference: 'CAJA-002',
  });
  expect(await getInvoice(admin, invOld.id)).toMatchObject({ status: 'paid', balanceCents: 0 });

  ids.invA2 = invA2.id;
  ids.invA3 = invA3.id;
  ids.invA4 = invA4.id;
  ids.invA5 = invA5.id;
  ids.invB1 = invB1.id;
  ids.invD1 = invD1.id;
  ids.invOld = invOld.id;

  // --- Expenses recorded by finance (3 in range + 1 outside) ---
  await createExpense(financeCtx, {
    category: 'facilities',
    vendor: 'Ferretería "La Cancha", S.A.S',
    description: 'Reparación de la red de la cancha 2',
    amountCents: 45_000,
    expenseDate: today,
    paymentMethod: 'cash',
    reference: 'FAC-100',
    notes: 'Compras: red, pintura\nincluye IVA',
  });
  await createExpense(financeCtx, {
    category: 'utilities',
    vendor: 'Energía Bogotá',
    description: 'Servicio de energía',
    amountCents: 35_000,
    expenseDate: today,
    paymentMethod: 'bank_transfer',
    reference: 'PAGO-ENERGIA',
  });
  await createExpense(financeCtx, {
    category: 'coaching',
    vendor: 'Entrenador invitado',
    description: 'Clínica de saque',
    amountCents: 20_000,
    expenseDate: day(-2),
    paymentMethod: 'card',
  });
  await createExpense(financeCtx, {
    category: 'marketing',
    vendor: 'Publicidad Vieja',
    description: 'Campaña del trimestre anterior',
    amountCents: 99_000,
    expenseDate: day(-60),
    paymentMethod: 'card',
  });
});

afterEach(() => {
  setPaymentGatewayForTesting(null);
});

afterAll(async () => {
  await closeDb();
});

function mainRange() {
  return { from: day(-30), to: today };
}

describe('financial summary', () => {
  it('matches the hand-computed ledger totals for a mixed scenario', async () => {
    const admin = await getAdmin();
    const summary = await getFinancialSummary(admin, mainRange());
    expect(summary).toEqual({
      from: day(-30),
      to: today,
      asOf: today,
      billedCents: 285_000,
      invoicesCount: 5,
      collectedCents: 260_000,
      paymentsCount: 5,
      expensesCents: 100_000,
      expensesCount: 3,
      netCashCents: 160_000,
      outstandingCents: 175_000,
      openInvoicesCount: 5,
      overdueCents: 90_000,
      overdueInvoicesCount: 3,
    });
  });

  it('filters by date range: past range excludes today’s invoices/payments and old expenses', async () => {
    const admin = await getAdmin();
    // Past range: only invoice A2 (issued -20, due -5) and the -2d expense are inside it.
    const past = await getFinancialSummary(admin, { from: day(-31), to: day(-1) });
    expect(past).toMatchObject({
      billedCents: 50_000,
      invoicesCount: 1,
      collectedCents: 0,
      paymentsCount: 0,
      expensesCents: 20_000,
      expensesCount: 1,
      netCashCents: -20_000,
      // Receivables are always as of today.
      outstandingCents: 175_000,
      openInvoicesCount: 5,
      overdueCents: 90_000,
      overdueInvoicesCount: 3,
    });

    // Range containing only the old invoice issued at -40 (paid today): billed counts by
    // issue date, collected by payment date.
    const old = await getFinancialSummary(admin, { from: day(-45), to: day(-35) });
    expect(old).toMatchObject({
      billedCents: 70_000,
      invoicesCount: 1,
      collectedCents: 0,
      paymentsCount: 0,
      expensesCents: 0,
      expensesCount: 0,
      netCashCents: 0,
    });

    // Invalid ranges / ranges over two years are rejected.
    await expect(getFinancialSummary(admin, { from: today, to: day(-1) })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      getFinancialSummary(admin, { from: '2020-01-01', to: today }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('income, receivables and expenses reports', () => {
  it('computes income by period, charge type and payment method', async () => {
    const admin = await getAdmin();
    const income = await getIncomeReport(admin, { ...mainRange(), groupBy: 'month' });
    expect(income.from).toBe(day(-30));
    expect(income.to).toBe(today);
    expect(income.groupBy).toBe('month');
    expect(income.billedCents).toBe(285_000);
    expect(income.collectedCents).toBe(260_000);

    expect(income.byChargeType).toEqual([
      { type: 'one_off', billedCents: 155_000, linesCount: 4 },
      { type: 'membership', billedCents: 100_000, linesCount: 1 },
      { type: 'class_tuition', billedCents: 30_000, linesCount: 1 },
    ]);
    expect(income.byPaymentMethod).toEqual([
      { method: 'cash', collectedCents: 150_000, paymentsCount: 2 },
      { method: 'bank_transfer', collectedCents: 80_000, paymentsCount: 2 },
      { method: 'wompi', collectedCents: 30_000, paymentsCount: 1 },
    ]);

    const sumBilled = income.series.reduce((total, row) => total + row.billedCents, 0);
    const sumCollected = income.series.reduce((total, row) => total + row.collectedCents, 0);
    expect(sumBilled).toBe(285_000);
    expect(sumCollected).toBe(260_000);
    expect(income.series.length).toBeGreaterThanOrEqual(1);
    for (const row of income.series) {
      expect(row.period).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    }

    // Daily grouping yields one row per calendar day with activity.
    const daily = await getIncomeReport(admin, { ...mainRange(), groupBy: 'day' });
    for (const row of daily.series) {
      expect(row.period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.period >= day(-30) && row.period <= today).toBe(true);
    }
    expect(daily.series.reduce((total, row) => total + row.billedCents, 0)).toBe(285_000);
    expect(daily.series.reduce((total, row) => total + row.collectedCents, 0)).toBe(260_000);
    // Today holds the invoices issued today (130k + 40k + 20k + 45k = 235k) and all payments (260k).
    expect(daily.series.find((row) => row.period === today)).toEqual({
      period: today,
      billedCents: 235_000,
      collectedCents: 260_000,
    });

    // Narrow range with only the old invoice: billed but not collected.
    const oldIncome = await getIncomeReport(admin, {
      from: day(-45),
      to: day(-35),
      groupBy: 'month',
    });
    expect(oldIncome.billedCents).toBe(70_000);
    expect(oldIncome.collectedCents).toBe(0);
    expect(oldIncome.byChargeType).toEqual([
      { type: 'one_off', billedCents: 70_000, linesCount: 1 },
    ]);
    expect(oldIncome.byPaymentMethod).toEqual([]);
  });

  it('computes outstanding receivables with aging buckets', async () => {
    const admin = await getAdmin();
    const receivables = await getReceivablesReport(admin, { asOf: today });
    expect(receivables.asOf).toBe(today);
    expect(receivables.totalCents).toBe(175_000);
    expect(receivables.count).toBe(5);
    expect(receivables.buckets).toEqual({
      current: { amountCents: 85_000, count: 2 },
      '1_30': { amountCents: 50_000, count: 1 },
      '31_60': { amountCents: 25_000, count: 1 },
      over_60: { amountCents: 15_000, count: 1 },
    });
    // Ordered by due date ascending: A5 (-75), A4 (-45), A2 (-5), A3 (+10), B2 (+20).
    expect(receivables.items.map((item) => item.invoiceId)).toEqual([
      ids.invA5,
      ids.invA4,
      ids.invA2,
      ids.invA3,
      ids.invD1,
    ]);
    const a2 = receivables.items.find((item) => item.invoiceId === ids.invA2)!;
    expect(a2).toMatchObject({
      memberName: 'Ana Pérez',
      balanceCents: 50_000,
      daysOverdue: 5,
      bucket: '1_30',
    });
    const d1 = receivables.items.find((item) => item.invoiceId === ids.invD1)!;
    expect(d1).toMatchObject({
      memberName: 'Diego Mora',
      totalCents: 45_000,
      balanceCents: 45_000,
      daysOverdue: 0,
      bucket: 'current',
    });

    // Bucket boundaries are deterministic.
    expect(agingBucketFor('2026-03-10', '2026-03-10')).toEqual({
      daysOverdue: 0,
      bucket: 'current',
    });
    expect(agingBucketFor('2026-03-10', '2026-03-11')).toEqual({ daysOverdue: 1, bucket: '1_30' });
    expect(agingBucketFor('2026-03-10', '2026-04-09')).toEqual({ daysOverdue: 30, bucket: '1_30' });
    expect(agingBucketFor('2026-03-10', '2026-04-10')).toEqual({
      daysOverdue: 31,
      bucket: '31_60',
    });
    expect(agingBucketFor('2026-03-10', '2026-05-09')).toEqual({
      daysOverdue: 60,
      bucket: '31_60',
    });
    expect(agingBucketFor('2026-03-10', '2026-05-10')).toEqual({
      daysOverdue: 61,
      bucket: 'over_60',
    });

    // Future cut-off: everything is still open and the buckets shift forward.
    const future = await getReceivablesReport(admin, { asOf: day(30) });
    expect(future.totalCents).toBe(175_000);
    // A2 due -5 -> 35 days (31_60); A3 due +10 -> 20 days and D1 due +20 -> 10 days (1_30);
    // A4 due -45 -> 75 days and A5 due -75 -> 105 days (over_60); nothing is current.
    expect(future.buckets).toEqual({
      current: { amountCents: 0, count: 0 },
      '1_30': { amountCents: 85_000, count: 2 },
      '31_60': { amountCents: 50_000, count: 1 },
      over_60: { amountCents: 40_000, count: 2 },
    });
    await expect(getReceivablesReport(admin, { asOf: '2026-02-30' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('computes expenses by category, method and period', async () => {
    const admin = await getAdmin();
    const report = await getExpensesReport(admin, { ...mainRange(), groupBy: 'month' });
    expect(report).toMatchObject({
      from: day(-30),
      to: today,
      groupBy: 'month',
      totalCents: 100_000,
      count: 3,
    });
    expect(report.byCategory).toEqual([
      { category: 'facilities', amountCents: 45_000, count: 1 },
      { category: 'utilities', amountCents: 35_000, count: 1 },
      { category: 'coaching', amountCents: 20_000, count: 1 },
    ]);
    expect(report.byMethod).toEqual([
      { method: 'cash', amountCents: 45_000, count: 1 },
      { method: 'bank_transfer', amountCents: 35_000, count: 1 },
      { method: 'card', amountCents: 20_000, count: 1 },
    ]);
    expect(report.series.reduce((total, row) => total + row.amountCents, 0)).toBe(100_000);

    const wide = await getExpensesReport(admin, {
      from: day(-90),
      to: today,
      groupBy: 'month',
    });
    expect(wide.totalCents).toBe(199_000);
    expect(wide.count).toBe(4);
    expect(wide.byCategory[0]).toEqual({ category: 'marketing', amountCents: 99_000, count: 1 });

    const daily = await getExpensesReport(admin, { ...mainRange(), groupBy: 'day' });
    expect(daily.series.find((row) => row.period === today)?.amountCents).toBe(80_000);
    expect(daily.series.find((row) => row.period === day(-2))?.amountCents).toBe(20_000);
  });
});

describe('report permissions and tenant isolation', () => {
  it('enforces finance/admin full access, manager summary only and rejects other roles', async () => {
    const admin = await getAdmin();
    for (const ctx of [admin, financeCtx]) {
      await expect(getFinancialSummary(ctx, mainRange())).resolves.toMatchObject({
        billedCents: 285_000,
      });
      await expect(getIncomeReport(ctx, mainRange())).resolves.toMatchObject({
        billedCents: 285_000,
      });
      await expect(getReceivablesReport(ctx, { asOf: today })).resolves.toMatchObject({
        totalCents: 175_000,
      });
      await expect(getExpensesReport(ctx, mainRange())).resolves.toMatchObject({
        totalCents: 100_000,
      });
      await expect(buildExpensesCsv(ctx, mainRange())).resolves.toContain('Ferretería');
    }

    // Club manager: summary allowed, detailed reports/exports forbidden.
    await expect(getFinancialSummary(managerCtx, mainRange())).resolves.toMatchObject({
      billedCents: 285_000,
      collectedCents: 260_000,
      expensesCents: 100_000,
    });
    await expect(getIncomeReport(managerCtx, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getReceivablesReport(managerCtx, { asOf: today })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(getExpensesReport(managerCtx, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(buildInvoicesCsv(managerCtx, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(buildPaymentsCsv(managerCtx, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(buildExpensesCsv(managerCtx, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(buildReceivablesCsv(managerCtx, { asOf: today })).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Front desk, coach and plain members have no reports:view permission.
    for (const outsider of [frontDeskCtx, coachCtx, memberCtx]) {
      await expect(getFinancialSummary(outsider, mainRange())).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(getIncomeReport(outsider, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
      await expect(getReceivablesReport(outsider, { asOf: today })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(getExpensesReport(outsider, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
      await expect(buildInvoicesCsv(outsider, mainRange())).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('never leaks another organization’s expenses, invoices or payments into the reports', async () => {
    const admin = await getAdmin();
    const otherOrg = await createOrganization('club-ajeno-reportes', 'Club Ajeno Reportes');
    await db()
      .insert(expensesTable)
      .values({
        organizationId: otherOrg.id,
        category: 'facilities',
        vendor: 'Proveedor ajeno',
        description: 'Gasto ajeno',
        amountCents: 999_000,
        expenseDate: today,
        paymentMethod: 'cash',
      })
      .returning();

    const [ownExpenses] = await db()
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.organizationId, admin.organizationId));
    expect(ownExpenses).toBeTruthy();

    const summary = await getFinancialSummary(admin, mainRange());
    expect(summary.expensesCents).toBe(100_000);
    expect(summary.billedCents).toBe(285_000);
    expect(summary.collectedCents).toBe(260_000);
    const expenses = await getExpensesReport(admin, mainRange());
    expect(expenses.totalCents).toBe(100_000);
    expect(expenses.byCategory.some((row) => row.amountCents === 999_000)).toBe(false);
    const csv = await buildExpensesCsv(admin, mainRange());
    expect(csv).not.toContain('Proveedor ajeno');
  });
});

describe('CSV exports', () => {
  it('serializes invoices and payments with UTF-8 BOM escaping', async () => {
    const admin = await getAdmin();
    const range = mainRange();

    // Invoices: 5 invoices issued in range (A1, A2, A3, B1, B2); the older ones are excluded.
    const invoicesCsv = await buildInvoicesCsv(admin, range);
    expect(invoicesCsv.startsWith('\uFEFF')).toBe(true);
    const invoiceRows = invoicesCsv.trimEnd().split('\r\n');
    expect(invoiceRows).toHaveLength(6);
    expect(invoiceRows[0]).toBe(
      '\uFEFFFactura,Miembro,Emisión,Vencimiento,Estado,Subtotal,Descuento,Total,Saldo,Moneda',
    );
    expect(invoicesCsv).toContain('Ana Pérez');
    expect(invoicesCsv).toContain('Bruno Gómez');
    expect(invoicesCsv).toContain('Diego Mora');
    expect(invoicesCsv).toContain('Pagada');
    expect(invoicesCsv).toContain('450.00');
    expect(invoicesCsv).toContain('50.00');
    expect(invoicesCsv).not.toContain('Carla Díaz');

    // Payments: 5 confirmed payments recorded today (cash, transfers, Wompi).
    const paymentsCsv = await buildPaymentsCsv(admin, range);
    expect(paymentsCsv.startsWith('\uFEFF')).toBe(true);
    const paymentRows = paymentsCsv.trimEnd().split('\r\n');
    expect(paymentRows[0]).toBe(
      '\uFEFFRecibo,Fecha,Estado,Método,Miembro,Factura,Monto,Moneda,Referencia,ID transacción',
    );
    expect(paymentRows).toHaveLength(6);
    expect(paymentsCsv).toContain('Wompi');
    expect(paymentsCsv).toContain('TRF-001');
    expect(paymentsCsv).toContain('TRF-CREDITO');
    expect(paymentsCsv).toContain('gw-report-1');
    expect(paymentsCsv).toContain('Confirmado');
    expect(paymentsCsv).toContain('CAJA-002');
  });

  it('escapes commas, quotes and new lines in expense exports and filters by range', async () => {
    const admin = await getAdmin();
    const expensesCsv = await buildExpensesCsv(admin, mainRange());
    expect(expensesCsv.startsWith('\uFEFF')).toBe(true);
    // Embedded LF in notes does not break CRLF row boundaries.
    const rows = expensesCsv.trimEnd().split('\r\n');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toBe(
      '\uFEFFFecha,Categoría,Proveedor,Descripción,Método,Referencia,Monto,Moneda,Notas,Adjunto',
    );
    expect(expensesCsv).toContain('"Ferretería ""La Cancha"", S.A.S"');
    expect(expensesCsv).toContain('"Compras: red, pintura\nincluye IVA"');
    expect(expensesCsv).toContain('450.00');
    expect(expensesCsv).toContain('350.00');
    expect(expensesCsv).toContain('200.00');
    expect(expensesCsv).not.toContain('Publicidad Vieja');

    const wide = await buildExpensesCsv(admin, { from: day(-90), to: today });
    expect(wide).toContain('Publicidad Vieja');
    expect(wide).toContain('990.00');

    const receivablesCsv = await buildReceivablesCsv(admin, { asOf: today });
    const receivableRows = receivablesCsv.trimEnd().split('\r\n');
    expect(receivableRows).toHaveLength(6);
    expect(receivableRows[0]).toBe(
      '\uFEFFFactura,Miembro,Emisión,Vencimiento,Estado,Total,Saldo,Días vencidos,Tramo',
    );
    expect(receivablesCsv).toContain('Más de 60 días');
    expect(receivablesCsv).toContain('1 a 30 días');
    expect(receivablesCsv).toContain('Corriente');
    expect(receivablesCsv).toContain('Ana Pérez');
    expect(receivablesCsv).toContain('Diego Mora');
    expect(receivablesCsv).not.toContain('Carla Díaz');
  });
});

describe('report API routes', () => {
  function apiRequest(path: string, cookie?: string): Request {
    return new Request(`${BASE}${path}`, {
      headers: cookie ? { cookie } : {},
    });
  }

  it('serves summary, detailed reports, CSV exports and PDF with role checks', async () => {
    const creds = seedAdminCredentials();
    const adminCookie = (await signInAs(creds.email, creds.password)).cookie;
    const financeCookie = (await signInAs('finance.reports@club.test', 'TestPass123!')).cookie;
    const managerCookie = (await signInAs('manager.reports@club.test', 'TestPass123!')).cookie;
    const memberCookie = (await signInAs('member.reports@club.test', 'TestPass123!')).cookie;

    // Unauthenticated requests are rejected.
    expect((await summaryRoute(apiRequest('/api/v1/reports/summary'))).status).toBe(401);
    expect((await exportRoute(apiRequest('/api/v1/reports/export?type=expenses'))).status).toBe(
      401,
    );

    const rangeQuery = `from=${day(-30)}&to=${today}`;

    // Summary is available to manager, finance and admin.
    for (const cookie of [adminCookie, financeCookie, managerCookie]) {
      const response = await summaryRoute(
        apiRequest(`/api/v1/reports/summary?${rangeQuery}`, cookie),
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: { summary: { billedCents: number; collectedCents: number } };
      };
      expect(body.data.summary).toMatchObject({ billedCents: 285_000, collectedCents: 260_000 });
    }
    expect(
      (await summaryRoute(apiRequest(`/api/v1/reports/summary?${rangeQuery}`, memberCookie)))
        .status,
    ).toBe(403);
    expect(
      (
        await summaryRoute(
          apiRequest('/api/v1/reports/summary?from=2026-02-01&to=2026-01-01', adminCookie),
        )
      ).status,
    ).toBe(422);

    // Detailed reports.
    const income = await incomeReportRoute(
      apiRequest(`/api/v1/reports/income?${rangeQuery}&groupBy=month`, financeCookie),
    );
    expect(income.status).toBe(200);
    expect(await income.json()).toMatchObject({
      data: { report: { billedCents: 285_000, collectedCents: 260_000, groupBy: 'month' } },
    });
    expect(
      (await incomeReportRoute(apiRequest(`/api/v1/reports/income?${rangeQuery}`, managerCookie)))
        .status,
    ).toBe(403);
    expect(
      (await incomeReportRoute(apiRequest(`/api/v1/reports/income?${rangeQuery}`, memberCookie)))
        .status,
    ).toBe(403);
    expect(
      (await incomeReportRoute(apiRequest('/api/v1/reports/income?groupBy=year', adminCookie)))
        .status,
    ).toBe(422);

    const receivables = await receivablesReportRoute(
      apiRequest(`/api/v1/reports/receivables?asOf=${today}`, financeCookie),
    );
    expect(receivables.status).toBe(200);
    expect(await receivables.json()).toMatchObject({
      data: { report: { asOf: today, totalCents: 175_000, count: 5 } },
    });
    expect(
      (
        await receivablesReportRoute(
          apiRequest(`/api/v1/reports/receivables?asOf=${today}`, managerCookie),
        )
      ).status,
    ).toBe(403);

    const expenses = await expensesReportRoute(
      apiRequest(`/api/v1/reports/expenses?${rangeQuery}`, adminCookie),
    );
    expect(expenses.status).toBe(200);
    expect(await expenses.json()).toMatchObject({
      data: { report: { totalCents: 100_000, count: 3 } },
    });
    expect(
      (
        await expensesReportRoute(
          apiRequest(`/api/v1/reports/expenses?${rangeQuery}`, managerCookie),
        )
      ).status,
    ).toBe(403);

    // CSV export route.
    const csvResponse = await exportRoute(
      apiRequest(`/api/v1/reports/export?type=expenses&${rangeQuery}`, financeCookie),
    );
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csvResponse.headers.get('content-disposition')).toBe(
      `attachment; filename="gastos_${day(-30)}_${today}.csv"`,
    );
    const csvBytes = new Uint8Array(await csvResponse.arrayBuffer());
    // UTF-8 BOM bytes (Response.text() strips it while decoding).
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
    expect(csvText.startsWith('\uFEFF')).toBe(true);
    expect(csvText).toContain('Ferretería');
    expect(csvText).not.toContain('Publicidad Vieja');

    for (const type of ['invoices', 'payments', 'receivables']) {
      const response = await exportRoute(
        apiRequest(`/api/v1/reports/export?type=${type}&${rangeQuery}&asOf=${today}`, adminCookie),
      );
      expect(response.status).toBe(200);
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
      expect(text.length).toBeGreaterThan(50);
    }
    expect(
      (
        await exportRoute(
          apiRequest(`/api/v1/reports/export?type=expenses&${rangeQuery}`, managerCookie),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await exportRoute(
          apiRequest(`/api/v1/reports/export?type=expenses&${rangeQuery}`, memberCookie),
        )
      ).status,
    ).toBe(403);
    expect(
      (await exportRoute(apiRequest('/api/v1/reports/export?type=payroll', adminCookie))).status,
    ).toBe(422);

    // Summary PDF route.
    const pdf = await summaryPdfRoute(
      apiRequest(`/api/v1/reports/summary.pdf?${rangeQuery}`, financeCookie),
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toBe(
      `inline; filename="reporte-financiero-${day(-30)}-${today}.pdf"`,
    );
    const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
    expect(new TextDecoder('latin1').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
    expect(
      (
        await summaryPdfRoute(
          apiRequest(`/api/v1/reports/summary.pdf?${rangeQuery}`, managerCookie),
        )
      ).status,
    ).toBe(403);
    expect(
      (await summaryPdfRoute(apiRequest(`/api/v1/reports/summary.pdf?${rangeQuery}`, memberCookie)))
        .status,
    ).toBe(403);
  });
});
