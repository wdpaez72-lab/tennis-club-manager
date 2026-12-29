import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET as dashboardRoute } from '@/app/api/v1/dashboard/route';
import { members, users, wompiTransactions } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { createCharge } from '@/modules/finance/charges';
import { createInvoice } from '@/modules/finance/invoices';
import { recordPayment } from '@/modules/finance/payments';
import { createExpense } from '@/modules/expenses/service';
import { createMember } from '@/modules/members/service';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { createBooking } from '@/modules/scheduling/bookings';
import { enrollMember } from '@/modules/scheduling/enrollments';
import { createFacility } from '@/modules/scheduling/facilities';
import { createProgram } from '@/modules/scheduling/programs';
import { weekdayOfDate } from '@/modules/scheduling/recurrence';
import { getDashboardData } from '@/modules/dashboard/service';
import { assignRole, createUser, resetAndSeed, seedAdminCredentials, signInAs } from './helpers';

const db = () => getDb();
const BASE = 'http://localhost:3000';
const TZ = 'America/Bogota';

type TestUser = { id: string; name: string; email: string };

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: `session-dashboard-${user.id}` } });
}

async function makeUser(email: string, name: string, role: string) {
  const user = await createUser({ name, email });
  await assignRole(user.id, adminCtx.organizationId, role);
  return { user, ctx: await ctxFor({ id: user.id, name: user.name, email: user.email }) };
}

let adminCtx: OrgContext;
let finance: { user: TestUser; ctx: OrgContext };
let manager: { user: TestUser; ctx: OrgContext };
let frontDesk: { user: TestUser; ctx: OrgContext };
let coach: { user: TestUser; ctx: OrgContext };
let memberUser: { user: TestUser; ctx: OrgContext };
let today: string;

beforeEach(async () => {
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await ctxFor({ id: row!.id, name: row!.name, email: row!.email });
  today = getDateKeyInTimeZone(new Date(), TZ);

  finance = await makeUser('finance.dash@club.test', 'Fi Panel', 'finance');
  manager = await makeUser('manager.dash@club.test', 'Ge Panel', 'club_manager');
  frontDesk = await makeUser('frontdesk.dash@club.test', 'Re Panel', 'front_desk');
  coach = await makeUser('coach.dash@club.test', 'Co Panel', 'coach');
  memberUser = await makeUser('member.dash@club.test', 'Mi Panel', 'member');

  // --- Members: the portal member (with unpaid invoice + booking + enrollment) and another member ---
  const ana = await createMember(adminCtx, {
    firstName: 'Ana',
    lastName: 'Dashboard',
    birthDate: '1992-03-10',
    email: 'ana.dash@club.test',
    documentNumber: 'DASH-1',
  });
  await db().update(members).set({ userId: memberUser.user.id }).where(eq(members.id, ana.id));
  const bruno = await createMember(adminCtx, {
    firstName: 'Bruno',
    lastName: 'Dashboard',
    birthDate: '1988-07-22',
    email: 'bruno.dash@club.test',
    documentNumber: 'DASH-2',
  });

  // Ana: 30k invoice, 10k cash payment (partial, 20k balance due in 5 days).
  const anaCharge = await createCharge(adminCtx, {
    memberId: ana.id,
    type: 'one_off',
    description: 'Cargo Ana',
    amountCents: 30_000,
    dueDate: addDaysToDateOnly(today, 5),
  });
  const anaInvoice = await createInvoice(adminCtx, {
    memberId: ana.id,
    chargeIds: [anaCharge.id],
    issueDate: today,
    dueDate: addDaysToDateOnly(today, 5),
  });
  await recordPayment(adminCtx, {
    invoiceId: anaInvoice.id,
    amountCents: 10_000,
    method: 'cash',
    reference: 'CAJA-DASH',
  });

  // Bruno: 99k overdue invoice + pending bank transfer (not confirmed).
  const brunoCharge = await createCharge(adminCtx, {
    memberId: bruno.id,
    type: 'membership',
    description: 'Cargo Bruno',
    amountCents: 99_000,
    dueDate: addDaysToDateOnly(today, -2),
  });
  const brunoInvoice = await createInvoice(adminCtx, {
    memberId: bruno.id,
    chargeIds: [brunoCharge.id],
    issueDate: addDaysToDateOnly(today, -10),
    dueDate: addDaysToDateOnly(today, -2),
  });
  await recordPayment(adminCtx, {
    invoiceId: brunoInvoice.id,
    amountCents: 5_000,
    method: 'bank_transfer',
    reference: 'TRF-DASH',
  });

  // A Wompi transaction flagged for review (approved without a payment).
  await db()
    .insert(wompiTransactions)
    .values({
      organizationId: adminCtx.organizationId,
      invoiceId: brunoInvoice.id,
      memberId: bruno.id,
      reference: 'WOM-DASH-REVIEW',
      amountCents: 94_000,
      currency: 'COP',
      status: 'approved',
      statusMessage: 'requiere revisión',
      createdByUserId: memberUser.user.id,
    })
    .returning();

  // Today's expense.
  await createExpense(finance.ctx, {
    category: 'facilities',
    vendor: 'Proveedor panel',
    description: 'Gasto del panel',
    amountCents: 7_000,
    expenseDate: today,
    paymentMethod: 'cash',
  });

  // --- Scheduling: a group class today taught by the coach, Ana enrolled; a booking tomorrow ---
  const court = await createFacility(adminCtx, {
    name: 'Cancha Panel',
    facilityType: 'court',
    hourlyFeeCents: 0,
  });
  const program = await createProgram(adminCtx, {
    kind: 'group_class',
    name: 'Clase Panel',
    facilityId: court.id,
    coachUserId: coach.user.id,
    capacity: 4,
    priceCents: 12_000_000,
    billingCadence: 'monthly',
    startDate: today,
    endDate: addDaysToDateOnly(today, 14),
    recurrenceWeekday: weekdayOfDate(today),
    startTime: '09:00',
    endTime: '10:30',
    waitlistEnabled: false,
  });
  await enrollMember(adminCtx, { programId: program.id, memberId: ana.id });
  await createBooking(adminCtx, {
    kind: 'facility_reservation',
    memberId: ana.id,
    facilityId: court.id,
    startsAt: zonedDateTimeToUtc(addDaysToDateOnly(today, 1), '10:00', TZ).toISOString(),
    durationMinutes: 60,
  });
});

afterAll(async () => {
  await closeDb();
});

describe('role-aware dashboard data', () => {
  it('gives admin and finance the operations/finance overview with today’s agenda', async () => {
    for (const ctx of [adminCtx, finance.ctx]) {
      const data = await getDashboardData(ctx);
      expect(data.today).toBe(today);
      expect(data.member).toBeNull();
      expect(data.coach).toBeNull();
      expect(data.operations).toMatchObject({ activeMembersCount: 2 });
      expect(data.finance).toMatchObject({
        outstandingCents: 119_000,
        overdueCents: 99_000,
        overdueCount: 1,
        openInvoicesCount: 2,
        pendingTransfersCount: 1,
        wompiReviewCount: 1,
        collectedThisMonthCents: 10_000,
        expensesThisMonthCents: 7_000,
      });
      expect(data.finance?.nextDueDate).toBe(addDaysToDateOnly(today, -2));
      expect(data.finance?.recentPayments).toHaveLength(2);
      expect(data.finance?.recentPayments.map((payment) => payment.method).sort()).toEqual([
        'bank_transfer',
        'cash',
      ]);
      expect(data.finance?.recentPayments.find((p) => p.method === 'cash')).toMatchObject({
        memberName: 'Ana Dashboard',
        amountCents: 10_000,
        status: 'confirmed',
        invoiceId: expect.any(String),
      });
      // Today's agenda is permission-gated: admin/manager have bookings:view,
      // finance does not receive calendar events.
      if (ctx === adminCtx) {
        expect(
          data.todayEvents.some(
            (event) => event.type === 'session' && event.title === 'Clase Panel',
          ),
        ).toBe(true);
      } else {
        expect(data.todayEvents).toEqual([]);
      }
    }

    // Invitation counter: admin can invite staff + members; finance has no invitation permission.
    expect((await getDashboardData(adminCtx)).operations?.pendingInvitationsCount).toBe(0);
    expect((await getDashboardData(finance.ctx)).operations?.pendingInvitationsCount).toBeNull();
  });

  it('gives the club manager the finance summary and operations but no coach/member areas', async () => {
    const data = await getDashboardData(manager.ctx);
    expect(data.operations).toEqual({ activeMembersCount: 2, pendingInvitationsCount: 0 });
    expect(data.finance).toMatchObject({
      outstandingCents: 119_000,
      expensesThisMonthCents: 7_000,
    });
    expect(data.coach).toBeNull();
    expect(data.member).toBeNull();
    expect(data.todayEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('gives front desk operations and today’s agenda without finance figures', async () => {
    const data = await getDashboardData(frontDesk.ctx);
    expect(data.finance).toBeNull();
    expect(data.coach).toBeNull();
    expect(data.member).toBeNull();
    expect(data.operations).toEqual({ activeMembersCount: 2, pendingInvitationsCount: 0 });
    expect(data.todayEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('gives the coach only their own sessions (today + upcoming) and no finance/member data', async () => {
    const data = await getDashboardData(coach.ctx);
    expect(data.finance).toBeNull();
    expect(data.member).toBeNull();
    expect(data.operations).toBeNull();
    expect(data.coach).not.toBeNull();
    expect(data.coach?.todaySessions.map((event) => event.title)).toEqual(['Clase Panel']);
    expect(data.coach?.todaySessions.every((event) => event.coachUserId === coach.user.id)).toBe(
      true,
    );
    // Recurring program materializes future sessions inside the next 7 days.
    expect(data.coach?.upcomingSessions.length).toBeGreaterThanOrEqual(1);
    expect(
      data.coach?.upcomingSessions.every(
        (event) =>
          event.type === 'session' &&
          event.coachUserId === coach.user.id &&
          event.startsAt.getTime() >= Date.now(),
      ),
    ).toBe(true);
    expect(
      data.todayEvents.every(
        (event) => event.coachUserId === coach.user.id || event.type !== 'session',
      ),
    ).toBe(true);
  });

  it('gives members only their own household data: invoices, credit, sessions, bookings and offers', async () => {
    const data = await getDashboardData(memberUser.ctx);
    expect(data.finance).toBeNull();
    expect(data.coach).toBeNull();
    expect(data.operations).toBeNull();
    expect(data.member).not.toBeNull();
    const member = data.member!;
    // Only Ana's invoice is visible, never Bruno's.
    expect(member.unpaidInvoices).toHaveLength(1);
    expect(member.unpaidInvoices[0]).toMatchObject({
      number: expect.stringMatching(/^FAC-/),
      memberName: 'Ana Dashboard',
      balanceCents: 20_000,
      status: 'partially_paid',
      dueDate: addDaysToDateOnly(today, 5),
    });
    expect(member.unpaidInvoices.some((invoice) => invoice.balanceCents === 99_000)).toBe(false);
    expect(member.outstandingCents).toBe(20_000);
    expect(member.creditCents).toBe(0);
    expect(member.nextDueDate).toBe(addDaysToDateOnly(today, 5));
    expect(member.upcomingSessions.length).toBeGreaterThanOrEqual(1);
    expect(member.upcomingSessions.every((event) => event.type === 'session')).toBe(true);
    expect(member.upcomingBookings).toHaveLength(1);
    expect(member.upcomingBookings[0]).toMatchObject({
      type: 'booking',
      facilityName: 'Cancha Panel',
      memberName: 'Ana Dashboard',
    });
    expect(Array.isArray(member.offers)).toBe(true);
  });
});

describe('dashboard API route', () => {
  function apiRequest(path: string, cookie?: string): Request {
    return new Request(`${BASE}${path}`, { headers: cookie ? { cookie } : {} });
  }

  it('returns the caller’s scoped dashboard and requires authentication', async () => {
    expect((await dashboardRoute(apiRequest('/api/v1/dashboard'))).status).toBe(401);

    const adminSession = await signInAs(
      seedAdminCredentials().email,
      seedAdminCredentials().password,
    );
    const adminResponse = await dashboardRoute(
      apiRequest('/api/v1/dashboard', adminSession.cookie),
    );
    expect(adminResponse.status).toBe(200);
    const adminBody = (await adminResponse.json()) as {
      data: {
        dashboard: {
          finance: { outstandingCents: number; wompiReviewCount: number } | null;
          member: unknown;
          operations: { activeMembersCount: number } | null;
          today: string;
        };
      };
    };
    expect(adminBody.data.dashboard.today).toBe(today);
    expect(adminBody.data.dashboard.finance).toMatchObject({
      outstandingCents: 119_000,
      wompiReviewCount: 1,
    });
    expect(adminBody.data.dashboard.member).toBeNull();
    expect(adminBody.data.dashboard.operations).toMatchObject({ activeMembersCount: 2 });

    const memberSession = await signInAs('member.dash@club.test', 'TestPass123!');
    const memberResponse = await dashboardRoute(
      apiRequest('/api/v1/dashboard', memberSession.cookie),
    );
    expect(memberResponse.status).toBe(200);
    const memberBody = (await memberResponse.json()) as {
      data: {
        dashboard: {
          finance: unknown;
          member: { unpaidInvoices: Array<{ balanceCents: number; memberName: string }> } | null;
        };
      };
    };
    expect(memberBody.data.dashboard.finance).toBeNull();
    expect(memberBody.data.dashboard.member?.unpaidInvoices).toEqual([
      expect.objectContaining({ balanceCents: 20_000, memberName: 'Ana Dashboard' }),
    ]);
  });
});
