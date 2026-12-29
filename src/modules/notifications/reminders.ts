import { and, asc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import {
  bookings,
  enrollments,
  facilities,
  invoices,
  members,
  programSessions,
  programs,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { logAudit } from '@/modules/audit/service';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import type { OrganizationSettings } from '@/modules/organizations/context';
import { getOrganizationSettings } from '@/modules/organizations/settings';
import {
  emitBookingReminder,
  emitPaymentDueSoon,
  emitPaymentOverdue,
  emitSessionReminder,
} from './events';

export const INVOICE_DUE_SOON_DAYS = 3;

export interface SystemOrgContext {
  organizationId: string;
  settings: OrganizationSettings;
}

async function systemContext(
  organizationId: string,
  executor: DbExecutor,
): Promise<SystemOrgContext> {
  return { organizationId, settings: await getOrganizationSettings(organizationId, executor) };
}

export interface BookingReminderResult {
  scanned: number;
  reminders: number;
}

/**
 * Create upcoming booking/session reminders for everything starting within the
 * next `organization_settings.reminder_lead_hours` (default 24h) and not yet
 * reminded. Idempotent: reminder notifications use deterministic dedupe keys
 * (`booking-reminder:<booking>:<startsAt>`, `session-reminder:<session>:<member>`),
 * so re-running the job never duplicates inbox rows or deliveries.
 */
export async function processBookingReminderJob(
  organizationId: string,
  options: { now?: Date } = {},
): Promise<BookingReminderResult> {
  const now = options.now ?? new Date();
  return getDb().transaction(async (tx) => {
    const ctx = await systemContext(organizationId, tx);
    const leadHours = ctx.settings.reminderLeadHours ?? 24;
    const windowEnd = new Date(now.getTime() + leadHours * 3_600_000);
    let reminders = 0;

    const bookingRows = await tx
      .select({
        booking: bookings,
        firstName: members.firstName,
        lastName: members.lastName,
        facilityName: facilities.name,
      })
      .from(bookings)
      .innerJoin(
        members,
        and(eq(members.id, bookings.memberId), eq(members.organizationId, bookings.organizationId)),
      )
      .leftJoin(
        facilities,
        and(
          eq(facilities.id, bookings.facilityId),
          eq(facilities.organizationId, bookings.organizationId),
        ),
      )
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.status, 'scheduled'),
          gt(bookings.startsAt, now),
          lte(bookings.startsAt, windowEnd),
        ),
      )
      .orderBy(asc(bookings.startsAt));

    for (const row of bookingRows) {
      const result = await emitBookingReminder(tx, ctx, {
        memberId: row.booking.memberId,
        memberName: `${row.firstName} ${row.lastName}`.trim(),
        bookingId: row.booking.id,
        kind: row.booking.kind,
        startsAt: row.booking.startsAt,
        resourceName:
          row.facilityName ?? (row.booking.kind === 'private_lesson' ? 'Clase privada' : 'Reserva'),
      });
      if (result.notificationsCreated > 0) reminders += 1;
    }

    const sessionRows = await tx
      .select({
        session: programSessions,
        programName: programs.name,
        facilityName: facilities.name,
        memberId: enrollments.memberId,
        firstName: members.firstName,
        lastName: members.lastName,
      })
      .from(programSessions)
      .innerJoin(
        programs,
        and(
          eq(programs.id, programSessions.programId),
          eq(programs.organizationId, programSessions.organizationId),
        ),
      )
      .innerJoin(
        enrollments,
        and(
          eq(enrollments.programId, programSessions.programId),
          eq(enrollments.organizationId, programSessions.organizationId),
          eq(enrollments.status, 'active'),
        ),
      )
      .innerJoin(
        members,
        and(
          eq(members.id, enrollments.memberId),
          eq(members.organizationId, programSessions.organizationId),
        ),
      )
      .leftJoin(
        facilities,
        and(
          eq(facilities.id, programSessions.facilityId),
          eq(facilities.organizationId, programSessions.organizationId),
        ),
      )
      .where(
        and(
          eq(programSessions.organizationId, organizationId),
          eq(programSessions.status, 'scheduled'),
          gt(programSessions.startsAt, now),
          lte(programSessions.startsAt, windowEnd),
        ),
      );

    for (const row of sessionRows) {
      const result = await emitSessionReminder(tx, ctx, {
        memberId: row.memberId,
        memberName: `${row.firstName} ${row.lastName}`.trim(),
        sessionId: row.session.id,
        programId: row.session.programId,
        programName: row.programName,
        startsAt: row.session.startsAt,
        facilityName: row.facilityName ?? null,
      });
      if (result.notificationsCreated > 0) reminders += 1;
    }

    return { scanned: bookingRows.length + sessionRows.length, reminders };
  });
}

export interface InvoiceReminderResult {
  asOfDate: string;
  scanned: number;
  markedOverdue: number;
  dueSoon: number;
  overdue: number;
}

export interface InvoiceReminderOptions {
  asOfDate?: string;
  /** Which reminders to emit: `due_soon`, `overdue` or both (default). Overdue marking always runs when included. */
  kind?: 'due_soon' | 'overdue' | 'all';
  now?: Date;
}

/**
 * Payment reminder sweep for open invoices:
 * - invoices with balance > 0 and due date before `asOf` are marked `overdue`
 *   (audited as `invoice.overdue`) and receive one `payment_overdue`
 *   notification per invoice and day (dedupe key includes the date);
 * - invoices due within the next `INVOICE_DUE_SOON_DAYS` days receive one
 *   `payment_due_soon` notification per invoice and due date.
 * Safe to run repeatedly: dedupe keys prevent duplicate notifications.
 */
export async function processInvoiceReminderJob(
  organizationId: string,
  options: InvoiceReminderOptions = {},
): Promise<InvoiceReminderResult> {
  const now = options.now ?? new Date();
  const kind = options.kind ?? 'all';
  return getDb().transaction(async (tx) => {
    const ctx = await systemContext(organizationId, tx);
    const today = options.asOfDate ?? getDateKeyInTimeZone(now, ctx.settings.timezone);
    const dueSoonLimit = addDaysToDateOnly(today, INVOICE_DUE_SOON_DAYS);
    let markedOverdue = 0;
    let dueSoon = 0;
    let overdue = 0;

    const openRows = await tx
      .select({
        invoice: invoices,
        firstName: members.firstName,
        lastName: members.lastName,
      })
      .from(invoices)
      .innerJoin(
        members,
        and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
      )
      .where(
        and(
          eq(invoices.organizationId, organizationId),
          inArray(invoices.status, ['issued', 'partially_paid', 'overdue']),
          sql`${invoices.balanceCents} > 0`,
        ),
      )
      .orderBy(asc(invoices.dueDate), asc(invoices.number));

    for (const row of openRows) {
      const invoice = row.invoice;
      const memberName = `${row.firstName} ${row.lastName}`.trim();

      if (invoice.dueDate < today) {
        if (invoice.status !== 'overdue') {
          const updated = await tx
            .update(invoices)
            .set({ status: 'overdue', updatedAt: now })
            .where(
              and(
                eq(invoices.id, invoice.id),
                eq(invoices.organizationId, organizationId),
                inArray(invoices.status, ['issued', 'partially_paid']),
              ),
            )
            .returning({ id: invoices.id });
          if (updated.length > 0) {
            markedOverdue += 1;
            await logAudit(
              { organizationId, user: null },
              'invoice.overdue',
              { type: 'invoice', id: invoice.id },
              { before: { status: invoice.status }, after: { status: 'overdue' }, asOfDate: today },
              tx,
            );
          }
        }
        if (kind !== 'due_soon') {
          const result = await emitPaymentOverdue(tx, ctx, {
            memberId: invoice.memberId,
            memberName,
            invoiceId: invoice.id,
            invoiceNumber: invoice.number,
            balanceCents: invoice.balanceCents,
            dueDate: invoice.dueDate,
            asOf: today,
          });
          if (result.notificationsCreated > 0) overdue += 1;
        }
      } else if (invoice.dueDate <= dueSoonLimit && kind !== 'overdue') {
        const result = await emitPaymentDueSoon(tx, ctx, {
          memberId: invoice.memberId,
          memberName,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          balanceCents: invoice.balanceCents,
          dueDate: invoice.dueDate,
        });
        if (result.notificationsCreated > 0) dueSoon += 1;
      }
    }

    return { asOfDate: today, scanned: openRows.length, markedOverdue, dueSoon, overdue };
  });
}

export async function processInvoiceDueSoonJob(
  organizationId: string,
  payload: { asOfDate?: string } = {},
): Promise<InvoiceReminderResult> {
  return processInvoiceReminderJob(organizationId, {
    asOfDate: payload.asOfDate,
    kind: 'due_soon',
  });
}

export async function processInvoiceOverdueJob(
  organizationId: string,
  payload: { asOfDate?: string } = {},
): Promise<InvoiceReminderResult> {
  return processInvoiceReminderJob(organizationId, { asOfDate: payload.asOfDate, kind: 'overdue' });
}
