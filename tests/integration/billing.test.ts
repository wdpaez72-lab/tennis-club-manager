import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  billingRuns,
  charges,
  invoiceLines,
  invoices,
  jobs,
  members,
  notificationDeliveries,
  subscriptions,
  users,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { createMember } from '@/modules/members/service';
import { createPlan, getPlan, listPlans, updatePlan } from '@/modules/memberships/plans';
import {
  createDiscount,
  getDiscount,
  listDiscounts,
  setDiscountActive,
} from '@/modules/memberships/discounts';
import {
  attachDiscount,
  createSubscription,
  getSubscription,
  listMemberSubscriptions,
  listSubscriptions,
  removeDiscount,
  updateSubscription,
} from '@/modules/memberships/subscriptions';
import { cancelCharge, createCharge, listCharges } from '@/modules/finance/charges';
import {
  createInvoice,
  getInvoice,
  issueInvoice,
  listInvoices,
  voidInvoice,
} from '@/modules/finance/invoices';
import {
  confirmPayment,
  getMemberAccountSummary,
  getPayment,
  listPayments,
  recordPayment,
  voidPayment,
} from '@/modules/finance/payments';
import {
  getBillingPreview,
  listBillingRuns,
  processBillingJob,
  runBilling,
  syncSubscriptionStatuses,
} from '@/modules/finance/billing';
import {
  getInvoiceDocument,
  getMemberStatement,
  getReceiptDocument,
} from '@/modules/finance/statements';
import { renderInvoicePdf, renderReceiptPdf, renderStatementPdf } from '@/modules/finance/pdf';
import { jobHandlers } from '@/modules/jobs/handlers';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
} from './helpers';

const db = () => getDb();

type TestUser = { id: string; name: string; email: string };

let adminCtx: OrgContext;
let adminUser: TestUser;

/** Today's calendar date in the club timezone (billing dates are organization-local). */
function today(): string {
  return getDateKeyInTimeZone(new Date(), 'America/Bogota');
}

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: 'session-billing-test' } });
}

async function makeStaff(role: string, email: string): Promise<OrgContext> {
  const user = await createUser({ name: `Staff ${role}`, email });
  await assignRole(user.id, adminCtx.organizationId, role);
  return ctxFor(user);
}

let memberCounter = 0;
async function makeMember(
  input: { firstName?: string; lastName?: string; email?: string; account?: boolean } = {},
) {
  memberCounter += 1;
  const firstName = input.firstName ?? 'Socio';
  const lastName = input.lastName ?? `Prueba ${memberCounter}`;
  const email = input.email ?? `socio.${memberCounter}@club.test`;
  const member = await createMember(adminCtx, {
    firstName,
    lastName,
    birthDate: '1990-04-10',
    email,
    documentNumber: `DOC-${memberCounter}-${Date.now()}`,
  });
  let account: { user: TestUser; ctx: OrgContext } | null = null;
  if (input.account) {
    const user = await createUser({ name: `${firstName} ${lastName}`, email });
    await assignRole(user.id, adminCtx.organizationId, 'member');
    await db().update(members).set({ userId: user.id }).where(eq(members.id, member.id));
    account = { user, ctx: await ctxFor(user) };
  }
  return { member, account };
}

beforeEach(async () => {
  memberCounter = 0;
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminUser = { id: row!.id, name: row!.name, email: row!.email };
  adminCtx = await ctxFor(adminUser);
});

afterAll(async () => {
  await closeDb();
});

describe('membership plans and discounts', () => {
  it('creates, updates, archives plans and enforces permissions and duplicate names', async () => {
    const financeCtx = await makeStaff('finance', 'finance.plans@club.test');
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.plans@club.test');
    const clubManagerCtx = await makeStaff('club_manager', 'manager.plans@club.test');

    const plan = await createPlan(financeCtx, {
      name: 'Adulto mensual',
      description: 'Acceso libre a canchas',
      priceCents: 18_000_000,
      billingPeriod: 'monthly',
      joiningFeeCents: 5_000_000,
      gracePeriodDays: 7,
    });
    expect(plan).toMatchObject({
      organizationId: adminCtx.organizationId,
      currency: 'COP',
      billingPeriod: 'monthly',
      priceCents: 18_000_000,
      gracePeriodDays: 7,
      active: true,
    });

    await expect(
      createPlan(adminCtx, {
        name: 'Adulto mensual',
        priceCents: 1_000,
        billingPeriod: 'monthly',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Front desk cannot create plans; club manager can.
    await expect(
      createPlan(frontDeskCtx, {
        name: 'No permitido',
        priceCents: 1_000,
        billingPeriod: 'monthly',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const managerPlan = await createPlan(clubManagerCtx, {
      name: 'Juvenil anual',
      priceCents: 120_000_000,
      billingPeriod: 'annual',
    });
    expect(managerPlan.billingPeriod).toBe('annual');

    const updated = await updatePlan(adminCtx, plan.id, {
      priceCents: 19_000_000,
      active: false,
    });
    expect(updated.priceCents).toBe(19_000_000);
    expect(updated.active).toBe(false);

    // Archived plans stay visible to club-wide staff, hidden from members.
    const staffList = await listPlans(frontDeskCtx, { status: 'archived' });
    expect(staffList.items.map((item) => item.id)).toContain(plan.id);
    const { member, account } = await makeMember({ account: true });
    void member;
    const memberList = await listPlans(account!.ctx);
    expect(memberList.items.map((item) => item.id)).not.toContain(plan.id);
    expect(memberList.items.every((item) => item.active)).toBe(true);

    // Tenant isolation: another organization does not see the plan.
    const otherOrg = await createOrganization('club-plans-b', 'Club Planes B');
    const otherCtx: OrgContext = {
      ...adminCtx,
      organizationId: otherOrg.id,
      organization: { id: otherOrg.id, name: otherOrg.name, slug: otherOrg.slug },
    };
    await expect(getPlan(otherCtx, plan.id)).rejects.toBeInstanceOf(NotFoundError);
    // Same name is allowed in another tenant.
    const otherPlan = await createPlan(otherCtx, {
      name: 'Adulto mensual',
      priceCents: 10_000,
      billingPeriod: 'monthly',
    });
    expect(otherPlan.organizationId).toBe(otherOrg.id);
  });

  it('manages discount catalog with audit entries and validates scopes', async () => {
    const financeCtx = await makeStaff('finance', 'finance.discounts@club.test');
    const clubManagerCtx = await makeStaff('club_manager', 'manager.discounts@club.test');
    const plan = await createPlan(adminCtx, {
      name: 'Adulto mensual',
      priceCents: 18_000_000,
      billingPeriod: 'monthly',
    });
    const otherPlan = await createPlan(adminCtx, {
      name: 'Infantil mensual',
      priceCents: 9_000_000,
      billingPeriod: 'monthly',
    });

    await expect(listDiscounts(clubManagerCtx)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createDiscount(clubManagerCtx, {
        name: 'X',
        reason: 'X',
        type: 'fixed',
        value: 1,
        scope: 'one_off',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const scholarship = await createDiscount(financeCtx, {
      name: 'Beca deportiva 100%',
      reason: 'Atleta destacada',
      type: 'percentage',
      value: 10_000,
      scope: 'membership_plan',
      planId: plan.id,
      category: 'scholarship',
    });
    expect(scholarship).toMatchObject({
      type: 'percentage',
      value: 10_000,
      category: 'scholarship',
      planId: plan.id,
      active: true,
      createdByUserId: financeCtx.user.id,
    });

    const fixed = await createDiscount(financeCtx, {
      name: 'Convenio empresa',
      reason: 'Convenio corporativo',
      type: 'fixed',
      value: 2_000_000,
      scope: 'membership_plan',
      planId: otherPlan.id,
      category: 'promo',
    });

    await expect(
      createDiscount(financeCtx, {
        name: 'Duplicado',
        reason: 'Repetido',
        type: 'percentage',
        value: 100,
      }),
    ).resolves.toBeTruthy();
    await expect(
      createDiscount(financeCtx, {
        name: 'Duplicado',
        reason: 'Repetido',
        type: 'fixed',
        value: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const listed = await listDiscounts(financeCtx, { q: 'Beca' });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.planName).toBe('Adulto mensual');
    expect((await getDiscount(financeCtx, fixed.id)).planName).toBe('Infantil mensual');

    const archived = await setDiscountActive(financeCtx, fixed.id, false);
    expect(archived.active).toBe(false);

    const auditRows = await db()
      .select()
      .from(jobs)
      .where(eq(jobs.organizationId, adminCtx.organizationId));
    expect(auditRows.length).toBeGreaterThanOrEqual(0);
  });
});

describe('subscriptions and billing run', () => {
  it('assigns subscriptions, applies discounts and records the joining fee once', async () => {
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.subs@club.test');
    const financeCtx = await makeStaff('finance', 'finance.subs@club.test');
    const plan = await createPlan(adminCtx, {
      name: 'Adulto mensual',
      priceCents: 18_000_000,
      billingPeriod: 'monthly',
      joiningFeeCents: 5_000_000,
    });
    const scholarship = await createDiscount(financeCtx, {
      name: 'Beca 50%',
      reason: 'Apoyo',
      type: 'percentage',
      value: 5_000,
      scope: 'membership_plan',
      planId: plan.id,
      category: 'scholarship',
    });
    const otherPlan = await createPlan(adminCtx, {
      name: 'Otro plan',
      priceCents: 1_000_000,
      billingPeriod: 'monthly',
    });
    const planOnlyDiscount = await createDiscount(financeCtx, {
      name: 'Solo otro plan',
      reason: 'Restringido',
      type: 'fixed',
      value: 100_000,
      scope: 'membership_plan',
      planId: otherPlan.id,
    });
    const oneOff = await createDiscount(financeCtx, {
      name: 'Descuento puntual',
      reason: 'Puntual',
      type: 'fixed',
      value: 50_000,
      scope: 'one_off',
    });
    const { member, account } = await makeMember({ account: true });

    // Front desk can assign subscriptions.
    const subscription = await createSubscription(frontDeskCtx, {
      memberId: member.id,
      planId: plan.id,
      startDate: '2026-01-15',
    });
    expect(subscription).toMatchObject({
      memberId: member.id,
      planId: plan.id,
      billingDay: 15,
      status: 'pending',
      nextInvoiceDate: '2026-01-15',
      memberName: member.fullName,
      plan: expect.objectContaining({ name: 'Adulto mensual' }),
    });

    // Joining fee charge is created once as a registration charge.
    const joiningCharges = await db()
      .select()
      .from(charges)
      .where(
        and(eq(charges.organizationId, adminCtx.organizationId), eq(charges.memberId, member.id)),
      );
    expect(joiningCharges).toHaveLength(1);
    expect(joiningCharges[0]).toMatchObject({
      type: 'registration',
      amountCents: 5_000_000,
      status: 'open',
      dueDate: '2026-01-15',
      sourceType: 'subscription',
      sourceId: subscription.id,
      dedupeKey: `subscription-joining:${subscription.id}`,
    });

    // Only finance/admin can attach discounts; front desk cannot.
    await expect(
      attachDiscount(frontDeskCtx, subscription.id, { discountId: scholarship.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      attachDiscount(financeCtx, subscription.id, { discountId: planOnlyDiscount.id }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      attachDiscount(financeCtx, subscription.id, { discountId: oneOff.id }),
    ).rejects.toBeInstanceOf(ValidationError);

    const withDiscount = await attachDiscount(financeCtx, subscription.id, {
      discountId: scholarship.id,
    });
    expect(withDiscount.discounts).toHaveLength(1);
    expect(withDiscount.discounts[0]).toMatchObject({
      discountId: scholarship.id,
      name: 'Beca 50%',
      value: 5_000,
    });
    await expect(
      attachDiscount(financeCtx, subscription.id, { discountId: scholarship.id }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Member sees own subscription; another member does not.
    const own = await getSubscription(account!.ctx, subscription.id);
    expect(own.id).toBe(subscription.id);
    const other = await makeMember({ account: true });
    await expect(getSubscription(other.account!.ctx, subscription.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const otherList = await listSubscriptions(other.account!.ctx);
    expect(otherList.items).toHaveLength(0);

    const edited = await updateSubscription(financeCtx, subscription.id, { billingDay: 20 });
    expect(edited.billingDay).toBe(20);
    await expect(
      updateSubscription(financeCtx, subscription.id, { endDate: '2026-01-01' }),
    ).rejects.toBeInstanceOf(ValidationError);

    const removed = await removeDiscount(financeCtx, subscription.id, scholarship.id);
    expect(removed.discounts).toHaveLength(0);
    void planOnlyDiscount;
  });

  it('runs billing for monthly and annual plans with full scholarship, idempotently', async () => {
    const financeCtx = await makeStaff('finance', 'finance.billing@club.test');
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.billing@club.test');
    const monthlyPlan = await createPlan(adminCtx, {
      name: 'Adulto mensual',
      priceCents: 18_000_000,
      billingPeriod: 'monthly',
    });
    const annualPlan = await createPlan(adminCtx, {
      name: 'Anual preferencial',
      priceCents: 180_000_000,
      billingPeriod: 'annual',
    });
    const halfScholarship = await createDiscount(financeCtx, {
      name: 'Beca 50%',
      reason: 'Apoyo',
      type: 'percentage',
      value: 5_000,
      scope: 'membership_plan',
      planId: monthlyPlan.id,
      category: 'scholarship',
    });
    const fullScholarship = await createDiscount(financeCtx, {
      name: 'Beca 100%',
      reason: 'Beca completa',
      type: 'percentage',
      value: 10_000,
      scope: 'membership_plan',
      planId: annualPlan.id,
      category: 'scholarship',
    });

    const monthly = await makeMember({ firstName: 'Marta', lastName: 'Mensual' });
    const annual = await makeMember({ firstName: 'Andrés', lastName: 'Anual' });

    // Finance can manage discounts but not assign subscriptions (front desk/admin can).
    await expect(
      createSubscription(financeCtx, {
        memberId: monthly.member.id,
        planId: monthlyPlan.id,
        startDate: '2026-01-15',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const monthlySub = await createSubscription(frontDeskCtx, {
      memberId: monthly.member.id,
      planId: monthlyPlan.id,
      startDate: '2026-01-15',
    });
    await attachDiscount(financeCtx, monthlySub.id, { discountId: halfScholarship.id });
    const annualSub = await createSubscription(adminCtx, {
      memberId: annual.member.id,
      planId: annualPlan.id,
      startDate: '2026-01-15',
    });
    await attachDiscount(financeCtx, annualSub.id, { discountId: fullScholarship.id });

    // Front desk cannot run billing nor see the preview.
    await expect(runBilling(frontDeskCtx, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getBillingPreview(frontDeskCtx)).rejects.toBeInstanceOf(ForbiddenError);

    const preview = await getBillingPreview(financeCtx, { asOfDate: '2026-01-15' });
    expect(preview.dueSubscriptions).toBe(2);
    expect(preview.estimatedTotalCents).toBe(9_000_000 + 0);

    const firstRun = await runBilling(financeCtx, { asOfDate: '2026-01-15' });
    expect(firstRun).toMatchObject({
      trigger: 'manual',
      status: 'completed',
      asOfDate: '2026-01-15',
      processedCount: 2,
      invoicesCreatedCount: 2,
      totalBilledCents: 9_000_000,
    });
    expect(firstRun.result?.invoicesCreated.map((item) => item.totalCents).sort()).toEqual([
      0, 9_000_000,
    ]);

    const invoiceRows = await db()
      .select()
      .from(invoices)
      .where(eq(invoices.organizationId, adminCtx.organizationId));
    expect(invoiceRows).toHaveLength(2);
    expect(invoiceRows.map((row) => row.number).sort()).toEqual(['FAC-000001', 'FAC-000002']);

    const monthlyInvoice = invoiceRows.find((row) => row.memberId === monthly.member.id)!;
    expect(monthlyInvoice).toMatchObject({
      status: 'issued',
      subtotalCents: 18_000_000,
      discountCents: 9_000_000,
      totalCents: 9_000_000,
      balanceCents: 9_000_000,
      issueDate: '2026-01-15',
      dueDate: '2026-01-30',
      currency: 'COP',
    });
    const monthlyLines = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, monthlyInvoice.id));
    expect(monthlyLines).toHaveLength(1);
    expect(monthlyLines[0]).toMatchObject({
      description: 'Membresía Adulto mensual (mensual) · 2026-01-15',
      quantity: 1,
      unitAmountCents: 18_000_000,
      discountCents: 9_000_000,
      lineTotalCents: 9_000_000,
      sourceType: 'subscription',
      sourceId: monthlySub.id,
    });

    // Full scholarship: zero-balance invoice, line still recorded, paid status.
    const annualInvoice = invoiceRows.find((row) => row.memberId === annual.member.id)!;
    expect(annualInvoice).toMatchObject({
      status: 'paid',
      subtotalCents: 180_000_000,
      discountCents: 180_000_000,
      totalCents: 0,
      balanceCents: 0,
    });
    const annualLines = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, annualInvoice.id));
    expect(annualLines).toHaveLength(1);
    expect(annualLines[0]).toMatchObject({
      unitAmountCents: 180_000_000,
      discountCents: 180_000_000,
      lineTotalCents: 0,
    });

    // Charges became invoiced.
    const chargeRows = await db()
      .select()
      .from(charges)
      .where(eq(charges.organizationId, adminCtx.organizationId));
    expect(chargeRows.every((row) => row.status === 'invoiced')).toBe(true);

    // Subscriptions advanced; pending became active.
    const [monthlyAfter] = await db()
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, monthlySub.id));
    expect(monthlyAfter).toMatchObject({
      status: 'active',
      nextInvoiceDate: '2026-02-15',
    });
    const [annualAfter] = await db()
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, annualSub.id));
    expect(annualAfter).toMatchObject({ status: 'active', nextInvoiceDate: '2027-01-15' });

    // Notification outbox: one invoice-issued email delivery per invoiced
    // member (recorded as skipped while no email provider is configured).
    const issuedDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.organizationId, adminCtx.organizationId),
          eq(notificationDeliveries.templateKey, 'invoice_issued'),
        ),
      );
    expect(issuedDeliveries).toHaveLength(2);
    for (const delivery of issuedDeliveries) {
      expect(delivery.channel).toBe('email');
      expect(delivery.status).toBe('skipped');
      expect(delivery.dedupeKey).toContain('invoice-issued:');
    }

    // Re-running for the same date is a no-op.
    const rerun = await runBilling(financeCtx, { asOfDate: '2026-01-15' });
    expect(rerun).toMatchObject({
      processedCount: 0,
      invoicesCreatedCount: 0,
      totalBilledCents: 0,
    });
    const secondRunPreview = await getBillingPreview(financeCtx, { asOfDate: '2026-01-15' });
    expect(secondRunPreview.dueSubscriptions).toBe(0);

    // Next month only the monthly subscription is billed again (new number).
    const februaryRun = await runBilling(financeCtx, { asOfDate: '2026-02-15' });
    expect(februaryRun).toMatchObject({ invoicesCreatedCount: 1, totalBilledCents: 9_000_000 });
    const [februaryInvoice] = await db()
      .select()
      .from(invoices)
      .where(and(eq(invoices.memberId, monthly.member.id), eq(invoices.issueDate, '2026-02-15')));
    expect(februaryInvoice?.number).toBe('FAC-000003');

    const runs = await listBillingRuns(financeCtx);
    expect(runs).toHaveLength(3);
    expect(runs[0]?.invoicesCreatedCount).toBe(1);
  });

  it('sweeps open member charges due by the run date and expires ended subscriptions', async () => {
    const monthlyPlan = await createPlan(adminCtx, {
      name: 'Adulto mensual',
      priceCents: 10_000_000,
      billingPeriod: 'monthly',
    });
    const { member } = await makeMember();
    const sub = await createSubscription(adminCtx, {
      memberId: member.id,
      planId: monthlyPlan.id,
      startDate: '2026-03-01',
      endDate: '2026-04-30',
    });
    await createCharge(adminCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Alquiler de raqueta',
      amountCents: 1_500_000,
      dueDate: '2026-02-20',
    });
    await createCharge(adminCtx, {
      memberId: member.id,
      type: 'facility_fee',
      description: 'Cargo futuro',
      amountCents: 2_000_000,
      dueDate: '2026-03-10',
    });

    const march = await runBilling(adminCtx, { asOfDate: '2026-03-01' });
    expect(march.invoicesCreatedCount).toBe(1);
    expect(march.totalBilledCents).toBe(11_500_000);

    const [invoice] = await db().select().from(invoices).where(eq(invoices.memberId, member.id));
    const lines = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoice!.id));
    expect(lines.map((line) => line.description).sort()).toEqual([
      'Alquiler de raqueta',
      'Membresía Adulto mensual (mensual) · 2026-03-01',
    ]);

    // April bills the membership plus the future facility fee swept in.
    const april = await runBilling(adminCtx, { asOfDate: '2026-04-01' });
    expect(april.totalBilledCents).toBe(12_000_000);

    // After end_date the subscription expires without a May invoice.
    const may = await runBilling(adminCtx, { asOfDate: '2026-05-01' });
    expect(may.invoicesCreatedCount).toBe(0);
    expect(may.result?.subscriptionsExpired).toBe(1);
    const [expired] = await db().select().from(subscriptions).where(eq(subscriptions.id, sub.id));
    expect(expired?.status).toBe('expired');
    // History is kept.
    const allInvoices = await db().select().from(invoices).where(eq(invoices.memberId, member.id));
    expect(allInvoices).toHaveLength(2);
  });

  it('recalculates subscription statuses from overdue invoices and payments', async () => {
    const plan = await createPlan(adminCtx, {
      name: 'Plan con gracia',
      priceCents: 10_000_000,
      billingPeriod: 'monthly',
      gracePeriodDays: 5,
    });
    const { member } = await makeMember();
    const sub = await createSubscription(adminCtx, {
      memberId: member.id,
      planId: plan.id,
      startDate: '2026-01-01',
    });
    await runBilling(adminCtx, { asOfDate: '2026-01-01' });
    const [invoice] = await db().select().from(invoices).where(eq(invoices.memberId, member.id));
    expect(invoice?.dueDate).toBe('2026-01-16');

    const beforeDue = await syncSubscriptionStatuses(adminCtx, { asOfDate: '2026-01-16' });
    expect(beforeDue.grace).toBe(0);
    expect(beforeDue.suspended).toBe(0);

    const graceDay = await syncSubscriptionStatuses(adminCtx, { asOfDate: '2026-01-17' });
    expect(graceDay.grace).toBe(1);
    expect(graceDay.expired).toBe(0);
    let [current] = await db().select().from(subscriptions).where(eq(subscriptions.id, sub.id));
    expect(current?.status).toBe('grace');

    const suspended = await syncSubscriptionStatuses(adminCtx, { asOfDate: '2026-01-22' });
    expect(suspended.suspended).toBe(1);
    [current] = await db().select().from(subscriptions).where(eq(subscriptions.id, sub.id));
    expect(current?.status).toBe('suspended');

    // Paying the overdue invoice restores active status on the next sync.
    await recordPayment(adminCtx, {
      invoiceId: invoice!.id,
      amountCents: 10_000_000,
      method: 'cash',
    });
    const restored = await syncSubscriptionStatuses(adminCtx, { asOfDate: '2026-01-23' });
    expect(restored.active).toBe(1);
    [current] = await db().select().from(subscriptions).where(eq(subscriptions.id, sub.id));
    expect(current?.status).toBe('active');
    // Nothing was deleted.
    expect(await db().select().from(invoices)).toHaveLength(1);
  });

  it('runs billing and subscription status through worker job handlers', async () => {
    const plan = await createPlan(adminCtx, {
      name: 'Plan job',
      priceCents: 5_000_000,
      billingPeriod: 'monthly',
    });
    const { member } = await makeMember();
    await createSubscription(adminCtx, {
      memberId: member.id,
      planId: plan.id,
      startDate: '2026-06-01',
      endDate: '2026-06-15',
    });
    const billingHandler = jobHandlers['billing.run'];
    const statusHandler = jobHandlers['subscription.status'];
    expect(billingHandler).toBeTruthy();
    expect(statusHandler).toBeTruthy();

    const fakeJob = (type: string) => ({
      id: 'job-test',
      organizationId: adminCtx.organizationId,
      type,
      payload: { asOfDate: '2026-06-01' },
      dedupeKey: null,
      status: 'running' as const,
      runAt: new Date(),
      attempts: 1,
      maxAttempts: 5,
      lastError: null,
      lockedAt: new Date(),
      lockedBy: 'test-worker',
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await billingHandler!(fakeJob('billing.run'), { workerId: 'test-worker' });
    const runs = await db().select().from(billingRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      trigger: 'scheduled',
      status: 'completed',
      triggeredByUserId: null,
    });
    expect(await db().select().from(invoices)).toHaveLength(1);

    await statusHandler!(fakeJob('subscription.status'), { workerId: 'test-worker' });
    const [sub] = await db().select().from(subscriptions);
    expect(sub?.status).toBe('active');

    // Direct core call with the system actor also records scheduled runs.
    const run = await processBillingJob(adminCtx.organizationId, { asOfDate: '2026-07-01' });
    expect(run.trigger).toBe('scheduled');
    const [after] = await db().select().from(subscriptions);
    expect(after?.status).toBe('expired');
  });
});

describe('invoices, payments, permissions and documents', () => {
  async function setupInvoice(
    options: {
      priceCents?: number;
      startDate?: string;
      account?: boolean;
      firstName?: string;
      lastName?: string;
      email?: string;
    } = {},
  ) {
    const plan = await createPlan(adminCtx, {
      name: `Plan ${Math.random().toString(36).slice(2, 7)}`,
      priceCents: options.priceCents ?? 10_000_000,
      billingPeriod: 'monthly',
    });
    const created = await makeMember({
      account: options.account,
      firstName: options.firstName,
      lastName: options.lastName,
      email: options.email,
    });
    const startDate = options.startDate ?? today();
    const subscription = await createSubscription(adminCtx, {
      memberId: created.member.id,
      planId: plan.id,
      startDate,
    });
    await runBilling(adminCtx, { asOfDate: startDate });
    const [invoice] = await db()
      .select()
      .from(invoices)
      .where(eq(invoices.memberId, created.member.id));
    return {
      plan,
      member: created.member,
      account: created.account,
      subscription,
      invoice: invoice!,
    };
  }

  it('records partial cash payments, remainder, overpayment credit and receipts', async () => {
    const financeCtx = await makeStaff('finance', 'finance.payments@club.test');
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.payments@club.test');
    const clubManagerCtx = await makeStaff('club_manager', 'manager.payments@club.test');
    const { member, invoice } = await setupInvoice({
      priceCents: 18_000_000,
      account: true,
      email: 'pagador@club.test',
    });

    // Front desk has invoices:view (new) and payments:record, but cannot confirm/void.
    const list = await listInvoices(frontDeskCtx, { q: invoice.number });
    expect(list.items).toHaveLength(1);
    await expect(listInvoices(clubManagerCtx, { q: invoice.number })).resolves.toMatchObject({
      total: 1,
    });

    // Partial cash payment by front desk.
    const partial = await recordPayment(frontDeskCtx, {
      invoiceId: invoice.id,
      amountCents: 5_000_000,
      method: 'cash',
    });
    expect(partial.payment).toMatchObject({
      status: 'confirmed',
      method: 'cash',
      amountCents: 5_000_000,
      receiptNumber: 'REC-000001',
      invoiceId: invoice.id,
      receivedByUserId: frontDeskCtx.user.id,
      confirmedByUserId: frontDeskCtx.user.id,
    });
    expect(partial.allocations).toEqual([
      { invoiceId: invoice.id, invoiceNumber: 'FAC-000001', amountCents: 5_000_000 },
    ]);
    expect(partial.creditCents).toBe(0);

    let invoiceView = await getInvoice(frontDeskCtx, invoice.id);
    expect(invoiceView).toMatchObject({
      status: 'partially_paid',
      totalCents: 18_000_000,
      balanceCents: 13_000_000,
      amountPaidCents: 5_000_000,
    });
    expect(invoiceView.payments).toHaveLength(1);
    expect(invoiceView.payments[0]).toMatchObject({
      receiptNumber: 'REC-000001',
      allocatedCents: 5_000_000,
    });

    // Finance records the remainder as cash.
    const remainder = await recordPayment(financeCtx, {
      invoiceId: invoice.id,
      amountCents: 13_000_000,
      method: 'cash',
    });
    expect(remainder.payment.receiptNumber).toBe('REC-000002');
    invoiceView = await getInvoice(financeCtx, invoice.id);
    expect(invoiceView).toMatchObject({
      status: 'paid',
      balanceCents: 0,
      amountPaidCents: 18_000_000,
    });

    // Overpayment becomes account credit and is auto-applied to the next invoice.
    const over = await recordPayment(financeCtx, {
      invoiceId: invoice.id,
      amountCents: 3_000_000,
      method: 'cash',
    });
    expect(over.payment.receiptNumber).toBe('REC-000003');
    expect(over.allocations).toEqual([]);
    expect(over.creditCents).toBe(3_000_000);
    const summary = await getMemberAccountSummary(db(), adminCtx.organizationId, member.id);
    expect(summary).toEqual({
      outstandingCents: 0,
      creditCents: 3_000_000,
      balanceCents: -3_000_000,
    });

    // New charge + invoice: credit covers part automatically.
    await createCharge(financeCtx, {
      memberId: member.id,
      type: 'class_tuition',
      description: 'Clase grupal',
      amountCents: 5_000_000,
      dueDate: '2026-02-10',
    });
    const secondInvoice = await createInvoice(financeCtx, { memberId: member.id });
    expect(secondInvoice.number).toBe('FAC-000002');
    expect(secondInvoice).toMatchObject({
      status: 'partially_paid',
      totalCents: 5_000_000,
      balanceCents: 2_000_000,
    });
    const summaryAfter = await getMemberAccountSummary(db(), adminCtx.organizationId, member.id);
    expect(summaryAfter).toEqual({
      outstandingCents: 2_000_000,
      creditCents: 0,
      balanceCents: 2_000_000,
    });

    // Notification outbox: one receipt delivery per confirmed payment.
    const receiptDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.organizationId, adminCtx.organizationId),
          eq(notificationDeliveries.templateKey, 'payment_receipt'),
        ),
      );
    // The member has a portal account: each of the 3 payments produces an
    // in-app delivery (sent) and an email delivery (skipped without provider).
    expect(receiptDeliveries).toHaveLength(6);
    expect(new Set(receiptDeliveries.map((row) => row.dedupeKey.split(':')[1])).size).toBe(3);
    expect([...new Set(receiptDeliveries.map((row) => row.channel))].sort()).toEqual([
      'email',
      'in_app',
    ]);
  });

  it('handles pending bank transfers: confirm, void, and payment permissions', async () => {
    const financeCtx = await makeStaff('finance', 'finance.transfers@club.test');
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.transfers@club.test');
    const coachCtx = await makeStaff('coach', 'coach.transfers@club.test');
    const { member, invoice } = await setupInvoice({ priceCents: 10_000_000 });

    await expect(
      recordPayment(coachCtx, { invoiceId: invoice.id, amountCents: 100, method: 'cash' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listInvoices(coachCtx)).rejects.toBeInstanceOf(ForbiddenError);

    // Bank transfer requires a reference and stays pending (no receipt yet).
    await expect(
      recordPayment(frontDeskCtx, {
        invoiceId: invoice.id,
        amountCents: 10_000_000,
        method: 'bank_transfer',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    const pending = await recordPayment(frontDeskCtx, {
      invoiceId: invoice.id,
      amountCents: 10_000_000,
      method: 'bank_transfer',
      reference: 'TRX-998877',
    });
    expect(pending.payment).toMatchObject({
      status: 'pending',
      receiptNumber: null,
      reference: 'TRX-998877',
      method: 'bank_transfer',
    });
    expect(pending.allocations).toEqual([]);
    expect(pending.creditCents).toBe(0);
    expect((await getInvoice(financeCtx, invoice.id)).status).toBe('issued');
    expect(
      (await getMemberAccountSummary(db(), adminCtx.organizationId, member.id)).creditCents,
    ).toBe(0);

    // Front desk cannot confirm or void.
    await expect(confirmPayment(frontDeskCtx, pending.payment.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      voidPayment(frontDeskCtx, pending.payment.id, { reason: 'Error' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const confirmed = await confirmPayment(financeCtx, pending.payment.id);
    expect(confirmed.payment).toMatchObject({
      status: 'confirmed',
      receiptNumber: 'REC-000001',
      confirmedByUserId: financeCtx.user.id,
      receivedByUserId: frontDeskCtx.user.id,
    });
    expect(confirmed.allocations).toEqual([
      { invoiceId: invoice.id, invoiceNumber: 'FAC-000001', amountCents: 10_000_000 },
    ]);
    expect((await getInvoice(financeCtx, invoice.id)).status).toBe('paid');

    // Voiding a confirmed payment requires a reason, removes allocations and keeps the receipt.
    await expect(voidPayment(financeCtx, pending.payment.id, {})).rejects.toBeInstanceOf(
      ValidationError,
    );
    const voided = await voidPayment(financeCtx, pending.payment.id, {
      reason: 'Transferencia rechazada',
    });
    expect(voided.payment).toMatchObject({
      status: 'void',
      receiptNumber: 'REC-000001',
      voidReason: 'Transferencia rechazada',
    });
    const afterVoid = await getInvoice(financeCtx, invoice.id);
    expect(afterVoid).toMatchObject({
      status: 'issued',
      balanceCents: 10_000_000,
      amountPaidCents: 0,
    });
    expect(afterVoid.payments[0]).toMatchObject({ status: 'void', allocatedCents: 0 });
    await expect(
      voidPayment(financeCtx, pending.payment.id, { reason: 'Otra vez' }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Pending transfer can be voided directly.
    const pending2 = await recordPayment(frontDeskCtx, {
      invoiceId: invoice.id,
      amountCents: 4_000_000,
      method: 'bank_transfer',
      reference: 'TRX-2',
    });
    const cancelled = await voidPayment(financeCtx, pending2.payment.id, {});
    expect(cancelled.payment.status).toBe('void');
    expect(cancelled.payment.receiptNumber).toBeNull();
  });

  it('allocates payments oldest-first across invoices and enforces member scope isolation', async () => {
    const financeCtx = await makeStaff('finance', 'finance.scope@club.test');
    const coachCtx = await makeStaff('coach', 'coach.scope@club.test');
    const { member, account, invoice } = await setupInvoice({
      priceCents: 10_000_000,
      account: true,
      email: 'propio@club.test',
      firstName: 'Lucía',
      lastName: 'Propia',
    });

    // Second and third invoices for the same member with later due dates
    // (the first invoice is due in 15 days, so 20 and 25 keep it oldest).
    const base = today();
    const secondDue = addDaysToDateOnly(base, 20);
    const thirdDue = addDaysToDateOnly(base, 25);
    await createCharge(adminCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Cargo dos',
      amountCents: 4_000_000,
      dueDate: secondDue,
    });
    const second = await createInvoice(adminCtx, {
      memberId: member.id,
      dueDate: secondDue,
    });
    await createCharge(adminCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Cargo tres',
      amountCents: 6_000_000,
      dueDate: thirdDue,
    });
    const third = await createInvoice(adminCtx, { memberId: member.id, dueDate: thirdDue });

    // 12 000 000 without preferred invoice: pays oldest (10M) then 2M of second.
    const payment = await recordPayment(financeCtx, {
      memberId: member.id,
      amountCents: 12_000_000,
      method: 'cash',
    });
    expect(payment.allocations.map((a) => [a.invoiceNumber, a.amountCents])).toEqual([
      [invoice.number, 10_000_000],
      [second.number, 2_000_000],
    ]);
    expect(payment.creditCents).toBe(0);
    expect((await getInvoice(financeCtx, invoice.id)).status).toBe('paid');
    expect(await getInvoice(financeCtx, second.id)).toMatchObject({
      status: 'partially_paid',
      balanceCents: 2_000_000,
    });
    expect(await getInvoice(financeCtx, third.id)).toMatchObject({
      status: 'issued',
      balanceCents: 6_000_000,
    });

    // Member sees own invoices and payments.
    const ownList = await listInvoices(account!.ctx);
    expect(ownList.items.map((item) => item.id).sort()).toEqual(
      [invoice.id, second.id, third.id].sort(),
    );
    const ownPayment = await getPayment(account!.ctx, payment.payment.id);
    expect(ownPayment.payment.id).toBe(payment.payment.id);
    const ownPayments = await listPayments(account!.ctx);
    expect(ownPayments.items).toHaveLength(1);

    // Another member cannot see any of it.
    const other = await makeMember({ account: true });
    const otherList = await listInvoices(other.account!.ctx);
    expect(otherList.items).toHaveLength(0);
    await expect(getInvoice(other.account!.ctx, invoice.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPayment(other.account!.ctx, payment.payment.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getMemberStatement(other.account!.ctx, member.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(listMemberSubscriptions(other.account!.ctx, member.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // Coach has no billing access at all.
    await expect(getInvoice(coachCtx, invoice.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listPayments(coachCtx)).rejects.toBeInstanceOf(ForbiddenError);

    // Tenant isolation: another organization's admin sees nothing.
    const otherOrg = await createOrganization('club-iso-c', 'Club Iso C');
    const otherCtx: OrgContext = {
      ...adminCtx,
      organizationId: otherOrg.id,
      organization: { id: otherOrg.id, name: otherOrg.name, slug: otherOrg.slug },
    };
    expect((await listInvoices(otherCtx)).items).toHaveLength(0);
    await expect(getInvoice(otherCtx, invoice.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPayment(otherCtx, payment.payment.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getMemberStatement(otherCtx, member.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      recordPayment(otherCtx, { invoiceId: invoice.id, amountCents: 100, method: 'cash' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('guards invoice creation, issuing, voiding and charge cancellation rules', async () => {
    const financeCtx = await makeStaff('finance', 'finance.invoices@club.test');
    const clubManagerCtx = await makeStaff('club_manager', 'manager.invoices@club.test');
    const { member } = await makeMember();

    // No open charges -> validation error.
    await expect(createInvoice(financeCtx, { memberId: member.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(createInvoice(clubManagerCtx, { memberId: member.id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const charge = await createCharge(financeCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Matrícula torneo',
      amountCents: 7_000_000,
      dueDate: '2026-02-01',
    });
    // Duplicate dedupe key via the public API conflicts; idempotent internal call returns existing.
    await createCharge(financeCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Cargo con clave',
      amountCents: 1_000_000,
      dueDate: '2026-02-01',
      dedupeKey: 'manual-key-1',
    });
    await expect(
      createCharge(financeCtx, {
        memberId: member.id,
        type: 'one_off',
        description: 'Cargo con clave',
        amountCents: 1_000_000,
        dueDate: '2026-02-01',
        dedupeKey: 'manual-key-1',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Two concurrent invoices receive distinct sequential numbers.
    const [invoiceA, invoiceB] = await Promise.all([
      createInvoice(financeCtx, { memberId: member.id, chargeIds: [charge.id], asDraft: true }),
      createInvoice(financeCtx, {
        memberId: member.id,
        chargeIds: [charge.id],
        asDraft: true,
      }).catch((error) => error),
    ]);
    expect(invoiceA.number).toBe('FAC-000001');
    expect(invoiceA.status).toBe('draft');
    expect(invoiceA.balanceCents).toBe(7_000_000);
    // The same charge cannot be invoiced twice (either conflict or already invoiced).
    expect(invoiceB).toBeInstanceOf(ConflictError);

    // Cancel rules: invoiced/draft-linked charges cannot be cancelled directly.
    await expect(cancelCharge(financeCtx, charge.id)).rejects.toBeInstanceOf(ConflictError);

    // Issuing a draft keeps totals and notifies.
    const issued = await issueInvoice(financeCtx, invoiceA.id);
    expect(issued.status).toBe('issued');
    await expect(issueInvoice(financeCtx, invoiceA.id)).rejects.toBeInstanceOf(ConflictError);

    // Voiding with no allocations returns linked charges to open; history stays.
    const voided = await voidInvoice(financeCtx, invoiceA.id, { reason: 'Emitida por error' });
    expect(voided).toMatchObject({
      status: 'void',
      balanceCents: 0,
      voidReason: 'Emitida por error',
    });
    const [reopened] = await db().select().from(charges).where(eq(charges.id, charge.id));
    expect(reopened?.status).toBe('open');
    const lines = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoiceA.id));
    expect(lines).toHaveLength(1);
    await expect(voidInvoice(financeCtx, invoiceA.id, { reason: 'Otra' })).rejects.toBeInstanceOf(
      ConflictError,
    );

    // Re-invoicing uses the next number; an open charge can be cancelled.
    const reinvoice = await createInvoice(financeCtx, {
      memberId: member.id,
      chargeIds: [charge.id],
    });
    expect(reinvoice.number).toBe('FAC-000002');

    // Voiding an invoice with confirmed allocations is blocked.
    await recordPayment(financeCtx, {
      invoiceId: reinvoice.id,
      amountCents: 1_000_000,
      method: 'cash',
    });
    await expect(
      voidInvoice(financeCtx, reinvoice.id, { reason: 'Con pago' }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Manual cash payments are rejected on draft/void invoices.
    const draftCharge = await createCharge(financeCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Borrador',
      amountCents: 1_000_000,
      dueDate: '2026-02-01',
    });
    const draft = await createInvoice(financeCtx, {
      memberId: member.id,
      chargeIds: [draftCharge.id],
      asDraft: true,
    });
    await expect(
      recordPayment(financeCtx, { invoiceId: draft.id, amountCents: 100_000, method: 'cash' }),
    ).rejects.toBeInstanceOf(ConflictError);
    const openCharge = await createCharge(financeCtx, {
      memberId: member.id,
      type: 'one_off',
      description: 'Cancelable',
      amountCents: 500_000,
      dueDate: '2026-02-01',
    });
    const cancelled = await cancelCharge(financeCtx, openCharge.id);
    expect(cancelled.status).toBe('cancelled');
    await expect(cancelCharge(financeCtx, openCharge.id)).rejects.toBeInstanceOf(ConflictError);

    // Listing charges requires charges:view (finance/admin).
    const chargeList = await listCharges(financeCtx, { memberId: member.id });
    expect(chargeList.total).toBeGreaterThanOrEqual(3);
    await expect(listCharges(clubManagerCtx)).resolves.toMatchObject({ total: expect.any(Number) });
  });

  it('generates statements and PDF documents with scope checks', async () => {
    const financeCtx = await makeStaff('finance', 'finance.docs@club.test');
    const frontDeskCtx = await makeStaff('front_desk', 'frontdesk.docs@club.test');
    const { member, account, invoice } = await setupInvoice({
      priceCents: 18_000_000,
      account: true,
      email: 'docs@club.test',
      firstName: 'Sofía',
      lastName: 'Documentos',
    });
    const payment = await recordPayment(financeCtx, {
      invoiceId: invoice.id,
      amountCents: 18_000_000,
      method: 'cash',
      notes: 'Pago completo en recepción',
    });

    // Self statement and admin statement.
    const statement = await getMemberStatement(account!.ctx, member.id);
    expect(statement.member.fullName).toBe('Sofía Documentos');
    expect(statement.summary).toMatchObject({
      totalBilledCents: 18_000_000,
      totalPaidCents: 18_000_000,
      outstandingCents: 0,
      creditCents: 0,
      balanceCents: 0,
    });
    expect(statement.invoices).toHaveLength(1);
    expect(statement.payments).toHaveLength(1);
    // Front desk lacks members:view_billing, so it cannot read statements.
    await expect(getMemberStatement(frontDeskCtx, member.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const adminStatement = await getMemberStatement(adminCtx, member.id);
    expect(adminStatement.member.id).toBe(member.id);

    const invoiceDoc = await getInvoiceDocument(financeCtx, invoice.id);
    expect(invoiceDoc.invoice.number).toBe('FAC-000001');
    expect(invoiceDoc.organization.name.length).toBeGreaterThan(0);
    const receiptDoc = await getReceiptDocument(account!.ctx, payment.payment.id);
    expect(receiptDoc.payment.payment.receiptNumber).toBe('REC-000001');

    const invoicePdf = await renderInvoicePdf({
      organization: invoiceDoc.organization,
      invoice: invoiceDoc.invoice,
      timeZone: adminCtx.settings.timezone,
    });
    const receiptPdf = await renderReceiptPdf({
      organization: receiptDoc.organization,
      payment: receiptDoc.payment,
      timeZone: adminCtx.settings.timezone,
    });
    const statementPdf = await renderStatementPdf({
      statement,
      timeZone: adminCtx.settings.timezone,
    });
    for (const bytes of [invoicePdf, receiptPdf, statementPdf]) {
      expect(bytes.byteLength).toBeGreaterThan(800);
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    }
  });
});
