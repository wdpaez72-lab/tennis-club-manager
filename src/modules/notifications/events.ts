import type { DbExecutor } from '@/lib/db';
import { formatDateTimeInTimeZone, getDateKeyInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { daysBetween } from '@/modules/memberships/schedule';
import { getOrganizationSettings } from '@/modules/organizations/settings';
import type { OrganizationSettings } from '@/modules/organizations/context';
import { resolveMemberRecipients } from './recipients';
import { notify, type NotifyResult } from './service';
import type { NotificationEventKey } from './types';

/**
 * Transactional event emitters used by domain services. Each helper resolves
 * the member's recipients (linked account or guardians), formats Spanish
 * labels in the organization's timezone/currency, and calls the notification
 * engine on the caller's transaction so notifications/deliveries/jobs commit
 * atomically with the business change.
 */
export interface NotificationEventContext {
  organizationId: string;
  settings: Pick<
    OrganizationSettings,
    'name' | 'locale' | 'timezone' | 'currency' | 'notificationChannels'
  >;
}

const EMPTY_RESULT: NotifyResult = {
  recipientCount: 0,
  notificationsCreated: 0,
  deliveriesCreated: 0,
  queued: 0,
  skipped: 0,
  jobsEnqueued: 0,
};

function localeOf(ctx: NotificationEventContext): string {
  return ctx.settings.locale || 'es-CO';
}

function currencyOf(ctx: NotificationEventContext): string {
  return ctx.settings.currency || 'COP';
}

function money(ctx: NotificationEventContext, cents: number): string {
  return formatMoney(cents, { locale: localeOf(ctx), currency: currencyOf(ctx) });
}

function dateTimeLabel(ctx: NotificationEventContext, date: Date): string {
  return formatDateTimeInTimeZone(date, ctx.settings.timezone, localeOf(ctx));
}

function dateLabel(ctx: NotificationEventContext, date: string): string {
  return formatDateOnly(date, localeOf(ctx));
}

function calendarLink(startsAt: Date, timeZone: string): string {
  return `/calendar?date=${getDateKeyInTimeZone(startsAt, timeZone)}`;
}

const BOOKING_KIND_LABELS: Record<string, string> = {
  private_lesson: 'clase privada',
  facility_reservation: 'reserva de cancha',
};

function bookingKindLabel(kind: string): string {
  return BOOKING_KIND_LABELS[kind] ?? 'reserva';
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  bank_transfer: 'Transferencia bancaria',
  wompi: 'Wompi',
};

async function notifyMemberEvent(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    eventKey: NotificationEventKey;
    memberId: string;
    memberName: string;
    data: Record<string, unknown>;
    dedupeKey: string;
  },
): Promise<NotifyResult> {
  const recipients = await resolveMemberRecipients(executor, ctx.organizationId, input.memberId);
  if (recipients.length === 0) return { ...EMPTY_RESULT };
  return notify(executor, ctx, {
    eventKey: input.eventKey,
    recipients,
    data: { memberName: input.memberName, ...input.data },
    dedupeKey: input.dedupeKey,
  });
}

export interface InvitationEventInput {
  organizationId: string;
  invitationId: string;
  email: string;
  inviteUrl: string;
  expiresAt: Date;
  roleLabel: string;
  recipientName?: string | null;
  locale?: string | null;
  /** Stable per-invitation/token suffix so resends to a new token send again. */
  dedupeKey: string;
}

/** Invitation email (external channels only; the invitee has no account yet). */
export async function emitInvitationSent(
  executor: DbExecutor,
  input: InvitationEventInput,
): Promise<NotifyResult> {
  const settings = await getOrganizationSettings(input.organizationId, executor);
  const locale = input.locale || settings.locale || 'es-CO';
  return notify(
    executor,
    { organizationId: input.organizationId, settings },
    {
      eventKey: 'invitation',
      recipients: [
        {
          userId: null,
          name: input.recipientName ?? input.email,
          email: input.email,
          phone: null,
          locale,
        },
      ],
      data: {
        organizationName: settings.name,
        recipientName: input.recipientName ?? input.email,
        roleLabel: input.roleLabel,
        expiresAtLabel: formatDateTimeInTimeZone(input.expiresAt, settings.timezone, locale),
        actionUrl: input.inviteUrl,
        link: input.inviteUrl,
      },
      dedupeKey: input.dedupeKey,
      skipInApp: true,
    },
  );
}

/** Welcome message after an invitation is accepted and the account exists. */
export async function emitWelcome(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: { userId: string; name: string; email: string; locale?: string | null },
): Promise<NotifyResult> {
  const settings = ctx.settings;
  return notify(executor, ctx, {
    eventKey: 'welcome',
    recipients: [
      {
        userId: input.userId,
        name: input.name,
        email: input.email,
        phone: null,
        locale: input.locale ?? localeOf(ctx),
      },
    ],
    data: { name: input.name, link: '/dashboard', organizationName: settings.name },
    dedupeKey: `welcome:${input.userId}`,
  });
}

/** Password reset email (security event: email only, never stored in the inbox). */
export async function emitPasswordReset(
  executor: DbExecutor,
  input: {
    organizationId: string;
    userId: string;
    name: string;
    email: string;
    locale?: string | null;
    resetUrl: string;
    expiresInMinutes?: number;
  },
): Promise<NotifyResult> {
  const settings = await getOrganizationSettings(input.organizationId, executor);
  return notify(
    executor,
    { organizationId: input.organizationId, settings },
    {
      eventKey: 'password_reset',
      recipients: [
        {
          userId: input.userId,
          name: input.name,
          email: input.email,
          phone: null,
          locale: input.locale ?? settings.locale ?? 'es-CO',
        },
      ],
      data: {
        name: input.name,
        organizationName: settings.name,
        actionUrl: input.resetUrl,
        link: input.resetUrl,
        expiresInMinutes: String(input.expiresInMinutes ?? 60),
      },
      skipInApp: true,
    },
  );
}

export async function emitEnrollmentConfirmed(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    enrollmentId: string;
    programId: string;
    programName: string;
    priceCents?: number;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'enrollment_confirmed',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      programName: input.programName,
      priceLabel: money(ctx, input.priceCents ?? 0),
      link: `/classes/${input.programId}`,
    },
    dedupeKey: `enrollment-confirmed:${input.enrollmentId}`,
  });
}

export async function emitEnrollmentCancelled(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    enrollmentId: string;
    programId: string;
    programName: string;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'enrollment_cancelled',
    memberId: input.memberId,
    memberName: input.memberName,
    data: { programName: input.programName, link: `/classes/${input.programId}` },
    dedupeKey: `enrollment-cancelled:${input.enrollmentId}`,
  });
}

export async function emitWaitlistOffer(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    entryId: string;
    programId: string;
    programName: string;
    expiresAt: Date;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'waitlist_offer',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      programName: input.programName,
      expiresAtLabel: dateTimeLabel(ctx, input.expiresAt),
      link: `/classes/${input.programId}`,
    },
    dedupeKey: `waitlist-offer:${input.entryId}:${input.expiresAt.getTime()}`,
  });
}

export async function emitWaitlistOfferExpired(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    entryId: string;
    programId: string;
    programName: string;
    expiresAt: Date;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'waitlist_offer_expired',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      programName: input.programName,
      expiresAtLabel: dateTimeLabel(ctx, input.expiresAt),
      link: `/classes/${input.programId}`,
    },
    dedupeKey: `waitlist-offer-expired:${input.entryId}:${input.expiresAt.getTime()}`,
  });
}

export async function emitBookingConfirmed(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    bookingId: string;
    kind: string;
    startsAt: Date;
    resourceName: string;
    priceCents: number;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'booking_confirmed',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      kindLabel: bookingKindLabel(input.kind),
      resourceName: input.resourceName,
      startsAtLabel: dateTimeLabel(ctx, input.startsAt),
      priceLabel: money(ctx, input.priceCents),
      link: calendarLink(input.startsAt, ctx.settings.timezone),
    },
    dedupeKey: `booking-confirmed:${input.bookingId}`,
  });
}

export async function emitBookingCancelled(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    bookingId: string;
    kind: string;
    startsAt: Date;
    resourceName: string;
    late: boolean;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'booking_cancelled',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      kindLabel: bookingKindLabel(input.kind),
      resourceName: input.resourceName,
      startsAtLabel: dateTimeLabel(ctx, input.startsAt),
      lateNote: input.late ? ' Se registró como cancelación tardía.' : '',
      link: calendarLink(input.startsAt, ctx.settings.timezone),
    },
    dedupeKey: `booking-cancelled:${input.bookingId}`,
  });
}

export async function emitBookingReminder(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    bookingId: string;
    kind: string;
    startsAt: Date;
    resourceName: string;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'booking_reminder',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      kindLabel: bookingKindLabel(input.kind),
      resourceName: input.resourceName,
      startsAtLabel: dateTimeLabel(ctx, input.startsAt),
      link: calendarLink(input.startsAt, ctx.settings.timezone),
    },
    dedupeKey: `booking-reminder:${input.bookingId}:${input.startsAt.toISOString()}`,
  });
}

export async function emitSessionReminder(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    sessionId: string;
    programId: string;
    programName: string;
    startsAt: Date;
    facilityName: string | null;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'session_reminder',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      programName: input.programName,
      startsAtLabel: dateTimeLabel(ctx, input.startsAt),
      facilityName: input.facilityName ?? 'instalaciones del club',
      link: `/classes/${input.programId}`,
    },
    dedupeKey: `session-reminder:${input.sessionId}:${input.memberId}`,
  });
}

export async function emitInvoiceIssued(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    invoiceId: string;
    invoiceNumber: string;
    totalCents: number;
    dueDate: string;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'invoice_issued',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      invoiceNumber: input.invoiceNumber,
      totalLabel: money(ctx, input.totalCents),
      dueDateLabel: dateLabel(ctx, input.dueDate),
      link: `/invoices/${input.invoiceId}`,
    },
    dedupeKey: `invoice-issued:${input.invoiceId}`,
  });
}

export async function emitPaymentReceipt(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    paymentId: string;
    receiptNumber: string | null;
    amountCents: number;
    method: string;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'payment_receipt',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      receiptNumber: input.receiptNumber ?? 'pendiente',
      amountLabel: money(ctx, input.amountCents),
      methodLabel: PAYMENT_METHOD_LABELS[input.method] ?? input.method,
      link: `/payments/${input.paymentId}/receipt`,
    },
    dedupeKey: `payment-receipt:${input.paymentId}`,
  });
}

export async function emitPaymentDueSoon(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    invoiceId: string;
    invoiceNumber: string;
    balanceCents: number;
    dueDate: string;
  },
): Promise<NotifyResult> {
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'payment_due_soon',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      invoiceNumber: input.invoiceNumber,
      balanceLabel: money(ctx, input.balanceCents),
      dueDateLabel: dateLabel(ctx, input.dueDate),
      link: `/invoices/${input.invoiceId}`,
    },
    dedupeKey: `invoice-due-soon:${input.invoiceId}:${input.dueDate}`,
  });
}

export async function emitPaymentOverdue(
  executor: DbExecutor,
  ctx: NotificationEventContext,
  input: {
    memberId: string;
    memberName: string;
    invoiceId: string;
    invoiceNumber: string;
    balanceCents: number;
    dueDate: string;
    asOf: string;
  },
): Promise<NotifyResult> {
  const days = Math.max(0, daysBetween(input.dueDate, input.asOf));
  return notifyMemberEvent(executor, ctx, {
    eventKey: 'payment_overdue',
    memberId: input.memberId,
    memberName: input.memberName,
    data: {
      invoiceNumber: input.invoiceNumber,
      balanceLabel: money(ctx, input.balanceCents),
      dueDateLabel: dateLabel(ctx, input.dueDate),
      daysOverdueLabel: days === 1 ? '1 día de atraso' : `${days} días de atraso`,
      link: `/invoices/${input.invoiceId}`,
    },
    dedupeKey: `invoice-overdue:${input.invoiceId}:${input.asOf}`,
  });
}
