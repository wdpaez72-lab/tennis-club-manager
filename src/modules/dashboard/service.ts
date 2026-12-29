import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { expenses, invitations, invoices, members, payments, wompiTransactions } from '@/db/schema';
import { getDb } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { hasClubWideMemberScope } from '@/modules/members/service';
import type { BillingActor } from '@/modules/memberships/access';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { getCalendar, type CalendarEvent } from '@/modules/scheduling/calendar';
import {
  listWaitlistOffersForScope,
  type WaitlistOfferView,
} from '@/modules/scheduling/enrollments';
import { getMemberCreditCents } from '@/modules/finance/payments';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';

export interface DashboardRecentPayment {
  id: string;
  receiptNumber: string | null;
  memberName: string;
  amountCents: number;
  method: 'cash' | 'bank_transfer' | 'wompi';
  status: 'pending' | 'confirmed' | 'failed' | 'void';
  paidAt: Date | null;
  invoiceId: string | null;
}

export interface DashboardOpenInvoice {
  id: string;
  number: string;
  memberId: string;
  memberName: string;
  dueDate: string;
  balanceCents: number;
  status: 'issued' | 'partially_paid' | 'overdue';
}

export interface DashboardData {
  today: string;
  /** Calendar events for today visible inside the actor's scope. */
  todayEvents: CalendarEvent[];
  operations: {
    activeMembersCount: number;
    pendingInvitationsCount: number | null;
  } | null;
  coach: {
    todaySessions: CalendarEvent[];
    upcomingSessions: CalendarEvent[];
  } | null;
  finance: {
    outstandingCents: number;
    overdueCents: number;
    overdueCount: number;
    openInvoicesCount: number;
    pendingTransfersCount: number;
    wompiReviewCount: number;
    collectedThisMonthCents: number;
    expensesThisMonthCents: number | null;
    nextDueDate: string | null;
    recentPayments: DashboardRecentPayment[];
  } | null;
  member: {
    upcomingSessions: CalendarEvent[];
    upcomingBookings: CalendarEvent[];
    unpaidInvoices: DashboardOpenInvoice[];
    nextDueDate: string | null;
    outstandingCents: number;
    creditCents: number;
    offers: WaitlistOfferView[];
  } | null;
}

/**
 * Role-aware dashboard data. Everything is scoped to the organization and to
 * the actor's permissions/scope:
 * - club-wide operations (today's calendar, member/invitation counters),
 * - finance summary (manager/finance/admin) with recent payments,
 * - coach's own sessions (today + next 7 days),
 * - member portal (self + linked juniors: upcoming sessions/bookings, unpaid
 *   invoices, account credit and waitlist offers).
 */
export async function getDashboardData(ctx: BillingActor): Promise<DashboardData> {
  const db = getDb();
  const org = ctx.organizationId;
  const tz = ctx.settings.timezone;
  const now = new Date();
  const today = getDateKeyInTimeZone(now, tz);
  const clubWide = hasClubWideMemberScope(ctx as never);
  const can = (permission: Parameters<typeof ctx.permissions.includes>[0]) =>
    ctx.permissions.includes(permission);

  let todayEvents: CalendarEvent[] = [];
  if (can('bookings:view')) {
    try {
      todayEvents = (await getCalendar(ctx, { from: today, to: today })).events;
    } catch {
      todayEvents = [];
    }
  }

  let operations: DashboardData['operations'] = null;
  if (clubWide && can('members:view')) {
    const [memberRow] = await db
      .select({ value: count() })
      .from(members)
      .where(and(eq(members.organizationId, org), eq(members.status, 'active')));
    let pendingInvitationsCount: number | null = null;
    if (can('invitations:invite_members') || can('invitations:invite_staff')) {
      const [inviteRow] = await db
        .select({ value: count() })
        .from(invitations)
        .where(
          and(
            eq(invitations.organizationId, org),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
            gte(invitations.expiresAt, now),
          ),
        );
      pendingInvitationsCount = Number(inviteRow?.value ?? 0);
    }
    operations = {
      activeMembersCount: Number(memberRow?.value ?? 0),
      pendingInvitationsCount,
    };
  }

  let coach: DashboardData['coach'] = null;
  // Only actual coaches get the teaching cards (managers/admins hold
  // `classes:manage_own` too, but the card is about sessions they teach).
  const isCoach = ctx.roles.includes('coach');
  if (isCoach && ctx.user.id) {
    const coachId = ctx.user.id;
    const todaySessions = todayEvents.filter(
      (event) => event.type === 'session' && event.coachUserId === coachId,
    );
    let upcomingSessions: CalendarEvent[] = [];
    if (can('bookings:view')) {
      try {
        const week = await getCalendar(ctx, {
          from: today,
          to: addDaysToDateOnly(today, 7),
          coachUserId: coachId,
        });
        upcomingSessions = week.events
          .filter(
            (event) =>
              event.type === 'session' &&
              event.coachUserId === coachId &&
              event.startsAt.getTime() >= now.getTime(),
          )
          .slice(0, 6);
      } catch {
        upcomingSessions = [];
      }
    }
    coach = { todaySessions, upcomingSessions };
  }

  let finance: DashboardData['finance'] = null;
  if (clubWide && (can('reports:view') || can('invoices:manage') || can('payments:reconcile'))) {
    const [openRow] = await db
      .select({
        count: count(),
        balance: sql<string>`coalesce(sum(${invoices.balanceCents}), 0)`,
        overdueBalance: sql<string>`coalesce(sum(case when ${invoices.dueDate} < ${today} then ${invoices.balanceCents} else 0 end), 0)`,
        overdueCount: sql<string>`coalesce(sum(case when ${invoices.dueDate} < ${today} then 1 else 0 end), 0)`,
        nextDueDate: sql<string | null>`min(${invoices.dueDate})`,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.organizationId, org),
          inArray(invoices.status, ['issued', 'partially_paid', 'overdue']),
          sql`${invoices.balanceCents} > 0`,
        ),
      );
    const [pendingRow] = await db
      .select({ value: count() })
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, org),
          eq(payments.status, 'pending'),
          eq(payments.method, 'bank_transfer'),
        ),
      );
    const [reviewRow] = await db
      .select({ value: count() })
      .from(wompiTransactions)
      .where(
        and(
          eq(wompiTransactions.organizationId, org),
          eq(wompiTransactions.status, 'approved'),
          isNull(wompiTransactions.paymentId),
        ),
      );
    const monthStart = `${today.slice(0, 8)}01`;
    const monthStartUtc = zonedDateTimeToUtc(monthStart, '00:00', tz);
    const [collectedRow] = await db
      .select({ value: sql<string>`coalesce(sum(${payments.amountCents}), 0)` })
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, org),
          eq(payments.status, 'confirmed'),
          gte(payments.paidAt, monthStartUtc),
        ),
      );
    let expensesThisMonthCents: number | null = null;
    if (can('expenses:view')) {
      const [expenseRow] = await db
        .select({ value: sql<string>`coalesce(sum(${expenses.amountCents}), 0)` })
        .from(expenses)
        .where(
          and(
            eq(expenses.organizationId, org),
            gte(expenses.expenseDate, monthStart),
            lte(expenses.expenseDate, today),
          ),
        );
      expensesThisMonthCents = Number(expenseRow?.value ?? 0);
    }
    const recentRows = await db
      .select({ payment: payments, firstName: members.firstName, lastName: members.lastName })
      .from(payments)
      .innerJoin(
        members,
        and(eq(members.id, payments.memberId), eq(members.organizationId, payments.organizationId)),
      )
      .where(eq(payments.organizationId, org))
      .orderBy(desc(payments.createdAt), desc(payments.id))
      .limit(5);
    finance = {
      outstandingCents: Number(openRow?.balance ?? 0),
      overdueCents: Number(openRow?.overdueBalance ?? 0),
      overdueCount: Number(openRow?.overdueCount ?? 0),
      openInvoicesCount: Number(openRow?.count ?? 0),
      pendingTransfersCount: Number(pendingRow?.value ?? 0),
      wompiReviewCount: Number(reviewRow?.value ?? 0),
      collectedThisMonthCents: Number(collectedRow?.value ?? 0),
      expensesThisMonthCents,
      nextDueDate: openRow?.nextDueDate ?? null,
      recentPayments: recentRows.map((row) => ({
        id: row.payment.id,
        receiptNumber: row.payment.receiptNumber,
        memberName: `${row.firstName} ${row.lastName}`.trim(),
        amountCents: row.payment.amountCents,
        method: row.payment.method,
        status: row.payment.status,
        paidAt: row.payment.paidAt,
        invoiceId: row.payment.invoiceId,
      })),
    };
  }

  let member: DashboardData['member'] = null;
  if (can('members:view')) {
    const scopeIds = await resolveOwnScopeMemberIds(ctx, db);
    if (scopeIds.length > 0) {
      let upcomingSessions: CalendarEvent[] = [];
      let upcomingBookings: CalendarEvent[] = [];
      if (can('bookings:view')) {
        try {
          const upcoming = await getCalendar(ctx, {
            from: today,
            to: addDaysToDateOnly(today, 30),
          });
          const future = upcoming.events.filter(
            (event) => event.startsAt.getTime() >= now.getTime(),
          );
          upcomingSessions = future.filter((event) => event.type === 'session').slice(0, 5);
          upcomingBookings = future.filter((event) => event.type === 'booking').slice(0, 5);
        } catch {
          upcomingSessions = [];
          upcomingBookings = [];
        }
      }
      const openRows =
        can('invoices:view') && can('members:view')
          ? await db
              .select({
                invoice: invoices,
                firstName: members.firstName,
                lastName: members.lastName,
              })
              .from(invoices)
              .innerJoin(
                members,
                and(
                  eq(members.id, invoices.memberId),
                  eq(members.organizationId, invoices.organizationId),
                ),
              )
              .where(
                and(
                  eq(invoices.organizationId, org),
                  inArray(invoices.memberId, scopeIds),
                  inArray(invoices.status, ['issued', 'partially_paid', 'overdue']),
                  sql`${invoices.balanceCents} > 0`,
                ),
              )
              .orderBy(asc(invoices.dueDate), asc(invoices.number))
              .limit(10)
          : [];
      let creditCents = 0;
      if (can('invoices:view')) {
        for (const memberId of scopeIds) {
          creditCents += await getMemberCreditCents(db, org, memberId);
        }
      }
      const unpaidInvoices: DashboardOpenInvoice[] = openRows.map((row) => ({
        id: row.invoice.id,
        number: row.invoice.number,
        memberId: row.invoice.memberId,
        memberName: `${row.firstName} ${row.lastName}`.trim(),
        dueDate: row.invoice.dueDate,
        balanceCents: row.invoice.balanceCents,
        status: row.invoice.status as DashboardOpenInvoice['status'],
      }));
      const offers = await listWaitlistOffersForScope(ctx, db);
      member = {
        upcomingSessions,
        upcomingBookings,
        unpaidInvoices,
        nextDueDate: unpaidInvoices.length > 0 ? unpaidInvoices[0]!.dueDate : null,
        outstandingCents: unpaidInvoices.reduce(
          (total, invoice) => total + invoice.balanceCents,
          0,
        ),
        creditCents,
        offers,
      };
    }
  }

  return { today, todayEvents, operations, coach, finance, member };
}
