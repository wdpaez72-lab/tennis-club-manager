import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { POST as markAllReadRoute } from '@/app/api/v1/notifications/read-all/route';
import { POST as markReadRoute } from '@/app/api/v1/notifications/[id]/read/route';
import { GET as listNotificationsRoute } from '@/app/api/v1/notifications/route';
import { GET as unreadCountRoute } from '@/app/api/v1/notifications/unread-count/route';
import { GET as deliveriesRoute } from '@/app/api/v1/notification-deliveries/route';
import {
  GET as preferencesGetRoute,
  PUT as preferencesPutRoute,
} from '@/app/api/v1/notification-preferences/route';
import {
  auditLogs,
  enrollments,
  jobs,
  members,
  notificationDeliveries,
  notificationPreferences,
  notifications,
  organizationSettings,
  users,
  waitlistEntries,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { getAuth } from '@/modules/auth/auth';
import { createCharge } from '@/modules/finance/charges';
import { createInvoice } from '@/modules/finance/invoices';
import { recordPayment } from '@/modules/finance/payments';
import { acceptInvitation, createMemberInvitation } from '@/modules/invitations/service';
import { createMember } from '@/modules/members/service';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import {
  setChannelProvidersForTesting,
  UnconfiguredProvider,
  PermanentDeliveryError,
  TransientDeliveryError,
  type EmailProvider,
  type OutboundEmail,
  type OutboundSms,
  type OutboundWhatsApp,
  type SmsProvider,
  type WhatsAppProvider,
} from '@/modules/notifications/channels';
import {
  processBookingReminderJob,
  processInvoiceReminderJob,
} from '@/modules/notifications/reminders';
import {
  getNotificationPreferences,
  getNotificationPreferencesForUser,
  getUnreadNotificationCount,
  listNotificationDeliveries,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notify,
  updateNotificationPreferences,
} from '@/modules/notifications/service';
import { processNotificationDispatchJob } from '@/modules/notifications/dispatch';
import { emitPasswordReset } from '@/modules/notifications/events';
import { sendPasswordResetForUser } from '@/modules/notifications/password-reset';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { createBooking, cancelBooking } from '@/modules/scheduling/bookings';
import {
  acceptWaitlistOffer,
  cancelEnrollment,
  enrollMember,
  expireWaitlistOffers,
  joinWaitlist,
} from '@/modules/scheduling/enrollments';
import { createFacility } from '@/modules/scheduling/facilities';
import { createProgram } from '@/modules/scheduling/programs';
import { weekdayOfDate } from '@/modules/scheduling/recurrence';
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
const PASSWORD = 'TestPass123!';

type TestUser = { id: string; name: string; email: string };

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: `session-notif-${user.id}` } });
}

class FakeEmailProvider implements EmailProvider {
  readonly name = 'fake-email';
  sent: OutboundEmail[] = [];
  failures: Error[] = [];
  configured = true;
  reason = 'Correo de prueba no configurado.';

  checkReadiness() {
    return this.configured
      ? { configured: true as const }
      : { configured: false as const, reason: this.reason };
  }

  async send(message: OutboundEmail) {
    const failure = this.failures.shift();
    if (failure) throw failure;
    if (!this.configured) throw new PermanentDeliveryError(this.reason);
    this.sent.push(message);
    return { providerMessageId: `fake-email-${this.sent.length}` };
  }
}

class FakeWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'fake-whatsapp';
  sent: OutboundWhatsApp[] = [];
  checkReadiness() {
    return { configured: true as const };
  }
  async send(message: OutboundWhatsApp) {
    this.sent.push(message);
    return { providerMessageId: `fake-wa-${this.sent.length}` };
  }
}

class FakeSmsProvider implements SmsProvider {
  readonly name = 'fake-sms';
  sent: OutboundSms[] = [];
  checkReadiness() {
    return { configured: true as const };
  }
  async send(message: OutboundSms) {
    this.sent.push(message);
    return { providerMessageId: `fake-sms-${this.sent.length}` };
  }
}

let adminCtx: OrgContext;
let financeCtx: OrgContext;
let today: string;
let day: (offset: number) => string;
let email: FakeEmailProvider;
let whatsapp: FakeWhatsAppProvider;
let sms: FakeSmsProvider;
let counter = 0;

async function makeMember(
  options: { account?: boolean; phone?: string | null; email?: string } = {},
) {
  counter += 1;
  const emailAddress = options.email ?? `notif.member.${counter}.${Date.now()}@club.test`;
  const firstName = 'Nora';
  const lastName = `Notifica ${counter}`;
  const created = await createMember(adminCtx, {
    firstName,
    lastName,
    birthDate: '1992-04-10',
    email: emailAddress,
    ...(options.phone ? { phone: options.phone } : {}),
    documentNumber: `NT-${counter}-${Date.now()}`,
  });
  if (options.account === false) {
    return {
      member: created,
      user: null,
      ctx: null,
      email: emailAddress,
      fullName: `${firstName} ${lastName}`,
    };
  }
  const user = await createUser({ name: `${firstName} ${lastName}`, email: emailAddress });
  await assignRole(user.id, adminCtx.organizationId, 'member');
  await db()
    .update(members)
    .set({ userId: user.id, phone: options.phone ?? null })
    .where(eq(members.id, created.id));
  const ctx = await ctxFor({ id: user.id, name: user.name, email: user.email });
  return { member: created, user, ctx, email: emailAddress, fullName: `${firstName} ${lastName}` };
}

async function makeInvoice(
  memberId: string,
  amountCents: number,
  opts: { issueDate?: string; dueDate?: string } = {},
) {
  const charge = await createCharge(adminCtx, {
    memberId,
    type: 'one_off',
    description: `Cargo notificación ${counter}-${amountCents}`,
    amountCents,
    dueDate: opts.dueDate ?? today,
  });
  return createInvoice(adminCtx, {
    memberId,
    chargeIds: [charge.id],
    issueDate: opts.issueDate ?? today,
    dueDate: opts.dueDate ?? day(10),
  });
}

async function deliveriesFor(templateKey: string) {
  return db()
    .select()
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.organizationId, adminCtx.organizationId),
        eq(notificationDeliveries.templateKey, templateKey),
      ),
    );
}

function emailDeliveryJob(deliveryIds: string[]) {
  return db()
    .select()
    .from(jobs)
    .where(
      and(eq(jobs.organizationId, adminCtx.organizationId), eq(jobs.type, 'notification.dispatch')),
    )
    .then((rows) =>
      rows.find((row) => {
        const ids = (row.payload as { deliveryIds?: string[] }).deliveryIds ?? [];
        return deliveryIds.every((id) => ids.includes(id));
      }),
    );
}

beforeEach(async () => {
  counter = 0;
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [adminRow] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await ctxFor({ id: adminRow!.id, name: adminRow!.name, email: adminRow!.email });
  const financeUser = await createUser({ name: 'Fin Notifica', email: 'finance.notif@club.test' });
  await assignRole(financeUser.id, adminCtx.organizationId, 'finance');
  financeCtx = await ctxFor({
    id: financeUser.id,
    name: financeUser.name,
    email: financeUser.email,
  });
  today = getDateKeyInTimeZone(new Date(), TZ);
  day = (offset: number) => addDaysToDateOnly(today, offset);
  email = new FakeEmailProvider();
  whatsapp = new FakeWhatsAppProvider();
  sms = new FakeSmsProvider();
  setChannelProvidersForTesting({ email, whatsapp, sms });
});

afterEach(() => {
  setChannelProvidersForTesting(null);
});

afterAll(async () => {
  await closeDb();
});

describe('transactional notification outbox', () => {
  it('creates inbox row, channel deliveries and the dispatch job atomically with the domain change', async () => {
    const member = await makeMember();
    const invoice = await makeInvoice(member.member.id, 50_000);
    const payment = await recordPayment(adminCtx, {
      invoiceId: invoice.id,
      amountCents: 50_000,
      method: 'cash',
    });

    const allRows = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.userId, member.user!.id));
    expect(allRows.map((row) => row.eventKey).sort()).toEqual([
      'invoice_issued',
      'payment_receipt',
    ]);
    const rows = allRows.filter((row) => row.eventKey === 'payment_receipt');
    expect(rows).toHaveLength(1);
    const notification = rows[0]!;
    expect(notification).toMatchObject({
      organizationId: adminCtx.organizationId,
      userId: member.user!.id,
      eventKey: 'payment_receipt',
      category: 'billing',
      readAt: null,
    });
    expect(notification.title).toContain(payment.payment.receiptNumber);
    expect(notification.body).toContain('Efectivo');
    expect(notification.data).toMatchObject({
      link: `/payments/${payment.payment.id}/receipt`,
    });

    const deliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, notification.id))
      .orderBy(notificationDeliveries.channel);
    expect(deliveries.map((row) => [row.channel, row.status]).sort()).toEqual([
      ['email', 'queued'],
      ['in_app', 'sent'],
    ]);
    const emailDelivery = deliveries.find((row) => row.channel === 'email')!;
    expect(emailDelivery).toMatchObject({
      recipient: member.email,
      templateKey: 'payment_receipt',
      attempts: 0,
      userId: member.user!.id,
    });
    expect(emailDelivery.dedupeKey).toBe(
      `payment-receipt:${payment.payment.id}:user:${member.user!.id}:email`,
    );

    const job = await emailDeliveryJob([emailDelivery.id]);
    expect(job).toBeTruthy();
    expect(job!.dedupeKey).toMatch(/^dispatch:payment-receipt:/);
    expect(job!.status).toBe('queued');
  });

  it('rolls back notifications, deliveries and jobs when the caller transaction fails', async () => {
    const member = await makeMember();
    const recipient = {
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: null,
      locale: 'es-CO',
    };
    const counts = async () => ({
      notifications: (await db().select().from(notifications)).length,
      deliveries: (await db().select().from(notificationDeliveries)).length,
      jobs: (await db().select().from(jobs)).length,
    });
    const before = await counts();
    await expect(
      db().transaction(async (tx) => {
        await notify(tx, adminCtx, {
          eventKey: 'announcement',
          recipients: [recipient],
          data: { title: 'Se revertirá', body: 'Este anuncio no debe persistir.' },
          dedupeKey: 'rollback-test',
        });
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');
    expect(await counts()).toEqual(before);
  });

  it('deduplicates inbox rows and deliveries per dedupe key', async () => {
    const member = await makeMember();
    const recipient = {
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: null,
      locale: 'es-CO',
    };
    const first = await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient],
      data: { title: 'Dedupe', body: 'Solo una vez.' },
      dedupeKey: 'same-event',
    });
    expect(first).toMatchObject({
      recipientCount: 1,
      notificationsCreated: 1,
      deliveriesCreated: 2,
      queued: 1,
      jobsEnqueued: 1,
    });
    const second = await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient],
      data: { title: 'Dedupe', body: 'Solo una vez.' },
      dedupeKey: 'same-event',
    });
    expect(second).toMatchObject({
      recipientCount: 1,
      notificationsCreated: 0,
      deliveriesCreated: 0,
      queued: 0,
      jobsEnqueued: 0,
    });
    expect(await db().select().from(notifications)).toHaveLength(1);
    expect(await db().select().from(notificationDeliveries)).toHaveLength(2);
  });
});

describe('dispatch worker: delivery outcomes, retries and skips', () => {
  it('sends queued deliveries with provider ids, skips unconfigured channels visibly and never resends', async () => {
    const member = await makeMember();
    const invoice = await makeInvoice(member.member.id, 50_000);
    const paid = await recordPayment(adminCtx, {
      invoiceId: invoice.id,
      amountCents: 50_000,
      method: 'cash',
    });
    const deliveries = await deliveriesFor('payment_receipt');
    const emailDelivery = deliveries.find((row) => row.channel === 'email')!;
    const job = await emailDeliveryJob([emailDelivery.id]);
    expect(job).toBeTruthy();

    const summary = await processNotificationDispatchJob(
      adminCtx.organizationId,
      job!.payload as Record<string, unknown>,
    );
    expect(summary).toMatchObject({ processed: 1, sent: 1, failed: 0, skipped: 0, retried: 0 });
    const [sentDelivery] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, emailDelivery.id));
    expect(sentDelivery).toMatchObject({
      status: 'sent',
      attempts: 1,
      providerMessageId: 'fake-email-1',
    });
    expect(sentDelivery?.sentAt).toBeInstanceOf(Date);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]).toMatchObject({ to: member.email });
    expect(email.sent[0]!.subject).toContain('Recibo de pago');
    expect(email.sent[0]!.text).toContain(
      `http://localhost:3000/payments/${paid.payment.id}/receipt`,
    );
    expect(email.sent[0]!.html).toContain('<!doctype html>');
    expect(email.sent[0]!.html).toContain('Recibo de pago');

    // Rerunning the job (or a sweep) does not send again.
    const rerun = await processNotificationDispatchJob(
      adminCtx.organizationId,
      job!.payload as Record<string, unknown>,
    );
    expect(rerun.processed).toBe(0);
    expect(email.sent).toHaveLength(1);

    // With no provider configured, new external deliveries are recorded as
    // skipped immediately with a visible reason and no dispatch job.
    setChannelProvidersForTesting(null);
    const jobsBefore = (await db().select().from(jobs)).length;
    const invoice2 = await makeInvoice(member.member.id, 20_000);
    await recordPayment(adminCtx, { invoiceId: invoice2.id, amountCents: 20_000, method: 'cash' });
    const skipped = (await deliveriesFor('payment_receipt')).filter(
      (row) => row.channel === 'email' && row.status === 'skipped',
    );
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.lastError).toContain('Correo no configurado');
    expect(skipped[0]!.attempts).toBe(0);
    expect((await db().select().from(jobs)).length).toBe(jobsBefore);

    // Provider becomes unavailable between queueing and dispatch → skipped.
    setChannelProvidersForTesting({ email, whatsapp, sms });
    const invoice3 = await makeInvoice(member.member.id, 30_000);
    await recordPayment(adminCtx, { invoiceId: invoice3.id, amountCents: 30_000, method: 'cash' });
    const queued = (await deliveriesFor('payment_receipt')).find(
      (row) => row.channel === 'email' && row.status === 'queued',
    )!;
    setChannelProvidersForTesting({
      email: new UnconfiguredProvider('email', 'Correo no configurado: proveedor retirado.'),
    });
    const lateSkip = await processNotificationDispatchJob(adminCtx.organizationId, {
      deliveryIds: [queued.id],
    });
    expect(lateSkip).toMatchObject({ processed: 1, skipped: 1, sent: 0 });
    const [lateDelivery] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, queued.id));
    expect(lateDelivery).toMatchObject({
      status: 'skipped',
      lastError: 'Correo no configurado: proveedor retirado.',
    });
  });

  it('retries transient errors with backoff, fails permanently on 4xx-style errors and dead-letters exhausted deliveries', async () => {
    const member = await makeMember();
    const recipient = {
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: '+57 300 111 2233',
      locale: 'es-CO',
    };
    // Slightly ahead of the wall clock so deliveries created below are due.
    const now = new Date(Date.now() + 5_000);

    // --- transient → retry → success ---
    email.failures.push(new TransientDeliveryError('timeout del proveedor'));
    const created = await notify(db(), adminCtx, {
      eventKey: 'welcome',
      recipients: [recipient],
      data: { name: member.fullName, link: '/dashboard' },
      dedupeKey: `retry-test:${member.user!.id}`,
    });
    expect(created.queued).toBe(1);
    const delivery = (
      await db()
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.templateKey, 'welcome'),
            eq(notificationDeliveries.channel, 'email'),
          ),
        )
    )[0]!;
    const firstJob = await db()
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.organizationId, adminCtx.organizationId),
          eq(jobs.dedupeKey, `dispatch:retry-test:${member.user!.id}`),
        ),
      );
    expect(firstJob).toHaveLength(1);

    const firstRun = await processNotificationDispatchJob(
      adminCtx.organizationId,
      { deliveryIds: [delivery.id] },
      now,
    );
    expect(firstRun).toMatchObject({ processed: 1, retried: 1, sent: 0, dead: 0 });
    const [afterFirst] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, delivery.id));
    expect(afterFirst).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastError: 'timeout del proveedor',
    });
    expect(afterFirst!.scheduledAt.getTime()).toBe(now.getTime() + 60_000);
    const retryJob = await db()
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.organizationId, adminCtx.organizationId),
          eq(jobs.dedupeKey, `dispatch:retry:${delivery.id}:1`),
        ),
      );
    expect(retryJob).toHaveLength(1);
    expect(retryJob[0]!.runAt.getTime()).toBe(now.getTime() + 60_000);
    expect((retryJob[0]!.payload as { deliveryIds: string[] }).deliveryIds).toEqual([delivery.id]);

    // Before the backoff time the delivery is not due yet.
    const early = await processNotificationDispatchJob(
      adminCtx.organizationId,
      { deliveryIds: [delivery.id] },
      new Date(now.getTime() + 30_000),
    );
    expect(early.processed).toBe(0);

    const secondRun = await processNotificationDispatchJob(
      adminCtx.organizationId,
      retryJob[0]!.payload as Record<string, unknown>,
      new Date(now.getTime() + 61_000),
    );
    expect(secondRun).toMatchObject({ processed: 1, sent: 1, retried: 0 });
    const [afterSecond] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, delivery.id));
    expect(afterSecond).toMatchObject({
      status: 'sent',
      attempts: 2,
      providerMessageId: 'fake-email-1',
      lastError: null,
    });
    expect(email.sent).toHaveLength(1);

    // --- permanent error → failed immediately, no retry ---
    email.failures.push(
      new PermanentDeliveryError('Resend rechazó el envío (HTTP 422): destinatario inválido'),
    );
    await notify(db(), adminCtx, {
      eventKey: 'welcome',
      recipients: [recipient],
      data: { name: member.fullName, link: '/dashboard' },
      dedupeKey: `permanent-test:${member.user!.id}`,
    });
    const permanentRun = await processNotificationDispatchJob(adminCtx.organizationId, {});
    expect(permanentRun).toMatchObject({ processed: 1, failed: 1, retried: 0 });
    const permanentDelivery = (
      await db()
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.organizationId, adminCtx.organizationId),
            eq(notificationDeliveries.status, 'failed'),
          ),
        )
    )[0]!;
    expect(permanentDelivery.attempts).toBe(1);
    expect(permanentDelivery.lastError).toContain('HTTP 422');
    expect(
      await db()
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.organizationId, adminCtx.organizationId),
            eq(jobs.type, 'notification.dispatch'),
            eq(jobs.dedupeKey, `dispatch:retry:${permanentDelivery.id}:1`),
          ),
        ),
    ).toHaveLength(0);

    // --- exhausting maxAttempts → dead ---
    email.failures.push(
      new TransientDeliveryError('sigue caído 1'),
      new TransientDeliveryError('sigue caído 2'),
    );
    await notify(db(), adminCtx, {
      eventKey: 'welcome',
      recipients: [recipient],
      data: { name: member.fullName, link: '/dashboard' },
      dedupeKey: `dead-test:${member.user!.id}`,
      maxAttempts: 2,
    });
    const deadDeliveryRow = (
      await db()
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.organizationId, adminCtx.organizationId),
            eq(notificationDeliveries.templateKey, 'welcome'),
            eq(notificationDeliveries.channel, 'email'),
            eq(
              notificationDeliveries.dedupeKey,
              `dead-test:${member.user!.id}:user:${member.user!.id}:email`,
            ),
          ),
        )
    )[0]!;
    expect(deadDeliveryRow.maxAttempts).toBe(2);
    const attemptNow = new Date();
    const attemptOne = await processNotificationDispatchJob(
      adminCtx.organizationId,
      { deliveryIds: [deadDeliveryRow.id] },
      attemptNow,
    );
    expect(attemptOne).toMatchObject({ retried: 1, dead: 0 });
    const attemptTwo = await processNotificationDispatchJob(
      adminCtx.organizationId,
      { deliveryIds: [deadDeliveryRow.id] },
      new Date(attemptNow.getTime() + 5 * 60_000),
    );
    expect(attemptTwo).toMatchObject({ dead: 1, retried: 0 });
    const [deadDelivery] = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, deadDeliveryRow.id));
    expect(deadDelivery).toMatchObject({
      status: 'dead',
      attempts: 2,
      lastError: 'sigue caído 2',
    });

    // Admin delivery log lists every outcome with counts; finance is forbidden.
    const log = await listNotificationDeliveries(adminCtx, {}, { page: 1, pageSize: 50 });
    expect(log.total).toBeGreaterThanOrEqual(4);
    expect(log.counts.sent).toBeGreaterThanOrEqual(1);
    expect(log.counts.failed).toBe(1);
    expect(log.counts.dead).toBe(1);
    await expect(listNotificationDeliveries(financeCtx, {})).rejects.toBeInstanceOf(ForbiddenError);
    const filtered = await listNotificationDeliveries(adminCtx, {
      status: 'failed',
      channel: 'email',
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]).toMatchObject({ status: 'failed', channel: 'email' });
  });

  it('queues and sends WhatsApp/SMS only for opted-in recipients with consent', async () => {
    const optedIn = await makeMember({ phone: '+57 300 555 7788' });
    const noConsent = await makeMember({ phone: '+57 300 555 9900' });
    await db()
      .update(organizationSettings)
      .set({
        notificationChannels: {
          inApp: true,
          email: true,
          whatsapp: true,
          sms: true,
          push: false,
        },
      })
      .where(eq(organizationSettings.organizationId, adminCtx.organizationId));
    // Refresh the cached admin context settings used by domain emitters.
    adminCtx = {
      ...adminCtx,
      settings: {
        ...adminCtx.settings,
        notificationChannels: { inApp: true, email: true, whatsapp: true, sms: true, push: false },
      },
    };
    await updateNotificationPreferences(optedIn.ctx!, [
      { category: 'scheduling', channel: 'whatsapp', enabled: true },
      { category: 'scheduling', channel: 'sms', enabled: true },
    ]);

    const facility = await createFacility(adminCtx, {
      name: 'Cancha Consentimiento',
      facilityType: 'court',
      hourlyFeeCents: 0,
    });
    const startsAt = zonedDateTimeToUtc(day(1), '10:00', TZ).toISOString();
    await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: optedIn.member.id,
      facilityId: facility.id,
      startsAt,
      durationMinutes: 60,
    });
    await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: noConsent.member.id,
      facilityId: facility.id,
      startsAt: zonedDateTimeToUtc(day(1), '12:00', TZ).toISOString(),
      durationMinutes: 60,
    });

    const rows = await deliveriesFor('booking_confirmed');
    const optedRows = rows.filter((row) => row.userId === optedIn.user!.id);
    const noConsentRows = rows.filter((row) => row.userId === noConsent.user!.id);
    expect(optedRows.map((row) => row.channel).sort()).toEqual([
      'email',
      'in_app',
      'sms',
      'whatsapp',
    ]);
    expect(noConsentRows.map((row) => row.channel).sort()).toEqual(['email', 'in_app']);
    const wa = optedRows.find((row) => row.channel === 'whatsapp')!;
    const smsRow = optedRows.find((row) => row.channel === 'sms')!;
    expect(wa).toMatchObject({ status: 'queued', recipient: '+57 300 555 7788' });
    expect(smsRow).toMatchObject({ status: 'queued', recipient: '+57 300 555 7788' });

    const summary = await processNotificationDispatchJob(adminCtx.organizationId, {
      deliveryIds: [wa.id, smsRow.id],
    });
    expect(summary).toMatchObject({ processed: 2, sent: 2 });
    expect(whatsapp.sent).toHaveLength(1);
    expect(whatsapp.sent[0]!.to).toBe('+57 300 555 7788');
    expect(whatsapp.sent[0]!.body).toContain('Cancha Consentimiento');
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]!.body).toContain('Cancha Consentimiento');
    expect(sms.sent[0]!.body).toContain('http://localhost:3000/calendar?date=');
  });
});

describe('preferences & consent', () => {
  it('lets members update non-essential channels, locks essential in-app/email and gates notifications', async () => {
    const member = await makeMember();
    const recipient = {
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: null,
      locale: 'es-CO',
    };
    const initial = await getNotificationPreferences(member.ctx!);
    expect(initial.preferences).toHaveLength(20);
    expect(
      initial.preferences.find((p) => p.category === 'billing' && p.channel === 'email'),
    ).toEqual({ category: 'billing', channel: 'email', enabled: true, editable: false });
    await expect(getNotificationPreferences(financeCtx)).rejects.toBeInstanceOf(ForbiddenError);

    // Locked essential channel cannot be disabled.
    await expect(
      updateNotificationPreferences(member.ctx!, [
        { category: 'billing', channel: 'email', enabled: false },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      updateNotificationPreferences(member.ctx!, [
        { category: 'scheduling', channel: 'in_app', enabled: false },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);
    // Unknown pairs are rejected.
    await expect(
      updateNotificationPreferences(member.ctx!, [
        { category: 'unknown' as never, channel: 'email', enabled: false },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);

    const updated = await updateNotificationPreferences(member.ctx!, [
      { category: 'announcements', channel: 'email', enabled: false },
      { category: 'announcements', channel: 'in_app', enabled: false },
      { category: 'scheduling', channel: 'whatsapp', enabled: true },
      // Sending an essential in_app/email=true is accepted as a no-op.
      { category: 'billing', channel: 'in_app', enabled: true },
    ]);
    const lookup = (category: string, channel: string) =>
      updated.preferences.find((p) => p.category === category && p.channel === channel)!;
    expect(lookup('announcements', 'email').enabled).toBe(false);
    expect(lookup('announcements', 'in_app').enabled).toBe(false);
    expect(lookup('scheduling', 'whatsapp').enabled).toBe(true);
    expect(lookup('billing', 'in_app').enabled).toBe(true);
    const stored = await db()
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, member.user!.id));
    expect(stored).toHaveLength(3);
    expect(stored.every((row) => row.consentSource === 'settings')).toBe(true);

    // Non-essential announcement honours opt-outs: skipped rows, no inbox row.
    const announcementResult = await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient],
      data: { title: 'Anuncio', body: 'Contenido del anuncio.' },
      dedupeKey: 'pref-announcement',
    });
    expect(announcementResult).toMatchObject({
      notificationsCreated: 0,
      queued: 0,
      skipped: 2,
      deliveriesCreated: 2,
    });
    const skippedRows = (
      await db()
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.userId, member.user!.id))
    ).filter((row) => row.dedupeKey.startsWith('pref-announcement:'));
    expect(skippedRows.map((row) => [row.channel, row.status, row.lastError])).toEqual([
      ['in_app', 'skipped', 'Desactivado por preferencia del usuario.'],
      ['email', 'skipped', 'Desactivado por preferencia del usuario.'],
    ]);

    // Essential events ignore preferences for in-app + email (always delivered).
    const essential = await notify(db(), adminCtx, {
      eventKey: 'payment_receipt',
      recipients: [recipient],
      data: {
        receiptNumber: 'REC-000009',
        amountLabel: '$ 10.000,00',
        methodLabel: 'Efectivo',
        link: '/payments/x/receipt',
      },
      dedupeKey: 'pref-essential',
    });
    expect(essential).toMatchObject({ notificationsCreated: 1, queued: 1, skipped: 0 });
    const essentialDeliveries = (
      await db()
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.userId, member.user!.id))
    ).filter((row) => row.dedupeKey.startsWith('pref-essential:'));
    expect(essentialDeliveries.map((row) => [row.channel, row.status]).sort()).toEqual([
      ['email', 'queued'],
      ['in_app', 'sent'],
    ]);

    // Preferences are per user: another member keeps defaults.
    const other = await makeMember();
    const otherPrefs = await getNotificationPreferencesForUser(
      adminCtx.organizationId,
      other.user!.id,
    );
    expect(
      otherPrefs.preferences.find((p) => p.category === 'announcements' && p.channel === 'email')
        ?.enabled,
    ).toBe(true);
  });
});

describe('reminder and billing notification jobs', () => {
  it('sends idempotent booking and session reminders inside the lead window', async () => {
    const member = await makeMember();
    const facility = await createFacility(adminCtx, {
      name: 'Cancha Recordatorios',
      facilityType: 'court',
      hourlyFeeCents: 0,
    });
    const bookingStart = zonedDateTimeToUtc(day(1), '10:00', TZ);
    const booking = await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: member.member.id,
      facilityId: facility.id,
      startsAt: bookingStart.toISOString(),
      durationMinutes: 60,
    });
    // A booking outside the 24h lead window is not reminded.
    await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: member.member.id,
      facilityId: facility.id,
      startsAt: zonedDateTimeToUtc(day(3), '10:00', TZ).toISOString(),
      durationMinutes: 60,
    });
    const program = await createProgram(adminCtx, {
      kind: 'group_class',
      name: 'Clase Recordatorio',
      facilityId: facility.id,
      capacity: 4,
      priceCents: 0,
      billingCadence: 'monthly',
      startDate: day(1),
      endDate: day(1),
      recurrenceWeekday: weekdayOfDate(day(1)),
      startTime: '12:00',
      endTime: '13:00',
      waitlistEnabled: false,
    });
    await enrollMember(adminCtx, { programId: program.id, memberId: member.member.id });

    // Run the reminder sweep two hours before the booking/session.
    const now = new Date(bookingStart.getTime() - 2 * 3_600_000);
    const first = await processBookingReminderJob(adminCtx.organizationId, { now });
    expect(first.reminders).toBe(2); // one booking reminder + one session reminder
    const reminderRows = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.userId, member.user!.id));
    const bookingReminders = reminderRows.filter((row) => row.eventKey === 'booking_reminder');
    const sessionReminders = reminderRows.filter((row) => row.eventKey === 'session_reminder');
    expect(bookingReminders).toHaveLength(1);
    expect(bookingReminders[0]!.body).toContain('Cancha Recordatorios');
    expect(bookingReminders[0]!.data).toMatchObject({
      link: expect.stringMatching(/^\/calendar\?date=/),
    });
    expect(sessionReminders).toHaveLength(1);
    expect(sessionReminders[0]!.title).toContain('Clase Recordatorio');
    expect(sessionReminders[0]!.data).toMatchObject({ link: `/classes/${program.id}` });

    // Rerun: dedupe keys prevent duplicate inbox rows and deliveries.
    const deliveriesBefore = await db().select().from(notificationDeliveries);
    const second = await processBookingReminderJob(adminCtx.organizationId, { now });
    expect(second.reminders).toBe(0);
    expect(await db().select().from(notificationDeliveries)).toHaveLength(deliveriesBefore.length);

    // Far outside the window nothing is reminded.
    const farFuture = new Date(day(10) + 'T12:00:00.000Z');
    const none = await processBookingReminderJob(adminCtx.organizationId, { now: farFuture });
    expect(none.reminders).toBe(0);

    // Cancelled bookings are never reminded.
    const otherStart = zonedDateTimeToUtc(day(1), '15:00', TZ);
    const cancelled = await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: member.member.id,
      facilityId: facility.id,
      startsAt: otherStart.toISOString(),
      durationMinutes: 60,
    });
    await cancelBooking(adminCtx, cancelled.id, {});
    const beforeCount = (
      await db().select().from(notifications).where(eq(notifications.eventKey, 'booking_reminder'))
    ).length;
    await processBookingReminderJob(adminCtx.organizationId, {
      now: new Date(otherStart.getTime() - 30 * 60_000),
    });
    expect(
      await db().select().from(notifications).where(eq(notifications.eventKey, 'booking_reminder')),
    ).toHaveLength(beforeCount);
    expect(booking.id).toBeTruthy();
  });

  it('marks overdue invoices (audited) and sends due-soon/overdue reminders once', async () => {
    const member = await makeMember();
    const { invoices } = await import('@/db/schema');
    // Already past due at creation (status overdue).
    const overdueInvoice = await makeInvoice(member.member.id, 60_000, {
      issueDate: day(-10),
      dueDate: day(-2),
    });
    expect(overdueInvoice.status).toBe('overdue');
    // Issued today and due in two days → inside the due-soon window.
    const dueSoonInvoice = await makeInvoice(member.member.id, 40_000, {
      issueDate: today,
      dueDate: day(2),
    });
    // Issued today and due in ten days → outside the due-soon window.
    const farInvoice = await makeInvoice(member.member.id, 30_000, {
      issueDate: today,
      dueDate: day(5),
    });
    // Issued today with a future due date, then backdated in DB to simulate an
    // issued invoice whose due date has just passed. The job must mark it overdue.
    const toMarkInvoice = await makeInvoice(member.member.id, 35_000, {
      issueDate: today,
      dueDate: day(5),
    });
    expect(toMarkInvoice.status).toBe('issued');
    await db()
      .update(invoices)
      .set({ dueDate: day(-1) })
      .where(eq(invoices.id, toMarkInvoice.id));

    const result = await processInvoiceReminderJob(adminCtx.organizationId, { asOfDate: today });
    // Only the issued invoice changed status; overdueInvoice was already overdue.
    expect(result.markedOverdue).toBe(1);
    expect(result.dueSoon).toBe(1);
    expect(result.overdue).toBe(2);
    const [marked] = await db().select().from(invoices).where(eq(invoices.id, toMarkInvoice.id));
    expect(marked?.status).toBe('overdue');
    const overdueAudits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, 'invoice.overdue'),
          eq(auditLogs.organizationId, adminCtx.organizationId),
        ),
      );
    expect(overdueAudits).toHaveLength(1);
    expect(overdueAudits[0]).toMatchObject({ entityType: 'invoice', entityId: toMarkInvoice.id });

    const rowsForEvent = async (eventKey: string) =>
      db()
        .select()
        .from(notifications)
        .where(
          and(eq(notifications.userId, member.user!.id), eq(notifications.eventKey, eventKey)),
        );
    const overdueNotifications = await rowsForEvent('payment_overdue');
    const dueSoonNotifications = await rowsForEvent('payment_due_soon');
    expect(overdueNotifications).toHaveLength(2);
    expect(dueSoonNotifications).toHaveLength(1);
    expect(dueSoonNotifications[0]!.title).toContain(dueSoonInvoice.number);
    expect(dueSoonNotifications[0]!.data).toMatchObject({ link: `/invoices/${dueSoonInvoice.id}` });
    const markedNotice = overdueNotifications.find(
      (row) => (row.data as { link?: string }).link === `/invoices/${toMarkInvoice.id}`,
    );
    expect(markedNotice).toBeTruthy();
    expect(markedNotice!.body).toContain('1 día de atraso');
    const alreadyOverdueNotice = overdueNotifications.find(
      (row) => (row.data as { link?: string }).link === `/invoices/${overdueInvoice.id}`,
    );
    expect(alreadyOverdueNotice!.body).toContain('2 días de atraso');
    // The far invoice is neither overdue nor due soon.
    expect(
      [...overdueNotifications, ...dueSoonNotifications].some((row) =>
        row.title.includes(farInvoice.number),
      ),
    ).toBe(false);

    // Rerunning the same day is idempotent: no duplicates, no extra audit.
    const rerun = await processInvoiceReminderJob(adminCtx.organizationId, { asOfDate: today });
    expect(rerun).toMatchObject({ markedOverdue: 0, dueSoon: 0, overdue: 0 });
    expect(await rowsForEvent('payment_overdue')).toHaveLength(2);
    expect(await rowsForEvent('payment_due_soon')).toHaveLength(1);
    expect(
      await db().select().from(auditLogs).where(eq(auditLogs.action, 'invoice.overdue')),
    ).toHaveLength(1);

    // Separate job kinds only emit their own reminders.
    await makeInvoice(member.member.id, 22_000, {
      issueDate: today,
      dueDate: day(3),
    });
    const onlyOverdue = await processInvoiceReminderJob(adminCtx.organizationId, {
      asOfDate: today,
      kind: 'overdue',
    });
    expect(onlyOverdue).toMatchObject({ dueSoon: 0, overdue: 0, markedOverdue: 0 });
    const onlyDueSoon = await processInvoiceReminderJob(adminCtx.organizationId, {
      asOfDate: today,
      kind: 'due_soon',
    });
    expect(onlyDueSoon).toMatchObject({ dueSoon: 1, overdue: 0, markedOverdue: 0 });
    expect(await rowsForEvent('payment_due_soon')).toHaveLength(2);
  });
});

describe('scheduling lifecycle notifications', () => {
  it('notifies enrollment confirmation/cancellation, waitlist offers, expiry and promotion', async () => {
    const first = await makeMember();
    const second = await makeMember();
    const facility = await createFacility(adminCtx, {
      name: 'Cancha Lista',
      facilityType: 'court',
      hourlyFeeCents: 0,
    });
    const program = await createProgram(adminCtx, {
      kind: 'group_class',
      name: 'Clase Lista Espera',
      facilityId: facility.id,
      capacity: 1,
      priceCents: 0,
      billingCadence: 'monthly',
      startDate: day(1),
      endDate: day(15),
      recurrenceWeekday: weekdayOfDate(day(1)),
      startTime: '09:00',
      endTime: '10:00',
      waitlistEnabled: true,
      waitlistOfferExpiryHours: 1,
    });
    const enrollmentFirst = await enrollMember(adminCtx, {
      programId: program.id,
      memberId: first.member.id,
    });
    await joinWaitlist(second.ctx!, { programId: program.id });
    await cancelEnrollment(adminCtx, enrollmentFirst.id, { reason: 'Cambio de horario' });

    const eventKeysFor = async (userId: string) =>
      (
        await db()
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, userId),
              eq(notifications.organizationId, adminCtx.organizationId),
            ),
          )
          .orderBy(notifications.createdAt)
      ).map((row) => row.eventKey);
    expect(await eventKeysFor(first.user!.id)).toEqual([
      'enrollment_confirmed',
      'enrollment_cancelled',
    ]);
    expect(await eventKeysFor(second.user!.id)).toEqual(['waitlist_offer']);
    const [offer] = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, second.user!.id),
          eq(notifications.eventKey, 'waitlist_offer'),
        ),
      );
    expect(offer!.title).toContain('Clase Lista Espera');
    expect(offer!.data).toMatchObject({ link: `/classes/${program.id}` });

    // Accepting the offer promotes the member and creates the enrollment notification.
    const entry = await db().select().from(waitlistEntries);
    const offered = entry.find(
      (row) => row.programId === program.id && row.memberId === second.member.id,
    )!;
    expect(offered.status).toBe('offered');
    await acceptWaitlistOffer(second.ctx!, offered.id);
    expect(await eventKeysFor(second.user!.id)).toEqual(['waitlist_offer', 'enrollment_confirmed']);

    // Expiry path: a new offered seat that times out notifies the expired member.
    const third = await makeMember();
    await joinWaitlist(third.ctx!, { programId: program.id });
    const activeSecond = (await db().select().from(enrollments)).find(
      (row) =>
        row.programId === program.id &&
        row.memberId === second.member.id &&
        row.status === 'active',
    )!;
    await cancelEnrollment(second.ctx!, activeSecond.id, {});
    const offeredThird = (await db().select().from(waitlistEntries)).find(
      (row) => row.programId === program.id && row.memberId === third.member.id,
    )!;
    expect(offeredThird.status).toBe('offered');
    const expiry = await expireWaitlistOffers(adminCtx, {
      now: new Date(offeredThird.offerExpiresAt!.getTime() + 1000),
    });
    expect(expiry.expired).toBeGreaterThanOrEqual(1);
    expect(await eventKeysFor(third.user!.id)).toEqual([
      'waitlist_offer',
      'waitlist_offer_expired',
    ]);
    const [expiredNotice] = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, third.user!.id),
          eq(notifications.eventKey, 'waitlist_offer_expired'),
        ),
      );
    expect(expiredNotice!.title).toContain('expiró');
  });
});

describe('invitation, welcome and password reset notifications', () => {
  it('queues invitation emails, sends a welcome notification on acceptance and queues password resets', async () => {
    const invitedEmail = 'invitada.notif@club.test';
    const created = await createMemberInvitation(adminCtx, {
      memberId: (await makeMember({ account: false, email: invitedEmail })).member.id,
    });
    const invitationDeliveries = await deliveriesFor('invitation');
    expect(invitationDeliveries).toHaveLength(1);
    const invitationDelivery = invitationDeliveries[0]!;
    expect(invitationDelivery).toMatchObject({
      channel: 'email',
      recipient: invitedEmail,
      status: 'queued',
    });
    expect(invitationDelivery.dedupeKey.startsWith(`invitation:${created.invitation.id}:`)).toBe(
      true,
    );
    const job = await emailDeliveryJob([invitationDelivery.id]);
    expect(job).toBeTruthy();
    await processNotificationDispatchJob(
      adminCtx.organizationId,
      job!.payload as Record<string, unknown>,
    );
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.to).toBe(invitedEmail);
    expect(email.sent[0]!.subject).toContain('Invitación a');
    expect(email.sent[0]!.text).toContain(created.inviteUrl);
    expect(email.sent[0]!.text).toContain('miembro del club');
    // No inbox row exists before the account is created.
    expect(await db().select().from(notifications)).toHaveLength(0);

    // Accepting the invitation creates the account and a welcome notification.
    const accepted = await acceptInvitation(created.token, {
      name: 'Invitada Notif',
      password: PASSWORD,
    });
    const welcomeRows = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.userId, accepted.userId));
    expect(welcomeRows).toHaveLength(1);
    expect(welcomeRows[0]).toMatchObject({ eventKey: 'welcome', category: 'account' });
    expect(welcomeRows[0]!.title).toContain('bienvenida');
    const welcomeDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, welcomeRows[0]!.id));
    expect(welcomeDeliveries.map((row) => [row.channel, row.status]).sort()).toEqual([
      ['email', 'queued'],
      ['in_app', 'sent'],
    ]);
    const welcomeEmail = welcomeDeliveries.find((row) => row.channel === 'email')!;
    const welcomeJob = await emailDeliveryJob([welcomeEmail.id]);
    expect(welcomeJob).toBeTruthy();
    await processNotificationDispatchJob(
      adminCtx.organizationId,
      welcomeJob!.payload as Record<string, unknown>,
    );
    const sentWelcome = email.sent.find(
      (message) => message.to === invitedEmail && message.subject.includes('bienvenida'),
    );
    expect(sentWelcome).toBeTruthy();
    expect(sentWelcome!.text).toContain('http://localhost:3000/dashboard');

    // Password reset: the Better Auth callback queues an email-only delivery.
    await db().update(users).set({ emailVerified: true }).where(eq(users.id, accepted.userId));
    await getAuth().api.requestPasswordReset({
      body: { email: invitedEmail, redirectTo: '/login' },
    });
    const resetDeliveries = await deliveriesFor('password_reset');
    expect(resetDeliveries).toHaveLength(1);
    expect(resetDeliveries[0]).toMatchObject({
      channel: 'email',
      recipient: invitedEmail,
      status: 'queued',
      userId: accepted.userId,
    });
    expect(resetDeliveries[0]!.data.actionUrl).toContain('/api/auth/reset-password/');
    expect(resetDeliveries[0]!.notificationId).toBeNull();
    const resetJob = await emailDeliveryJob([resetDeliveries[0]!.id]);
    await processNotificationDispatchJob(
      adminCtx.organizationId,
      resetJob!.payload as Record<string, unknown>,
    );
    const sentReset = email.sent.find((message) =>
      message.subject.includes('Restablece tu contraseña'),
    );
    expect(sentReset).toBeTruthy();
    expect(sentReset!.text).toContain('/api/auth/reset-password/');
    // Reset emails are never added to the in-app inbox.
    expect(
      (await db().select().from(notifications)).filter((row) => row.eventKey === 'password_reset'),
    ).toHaveLength(0);

    // Direct helper still works for users without a role fallback (default org).
    const direct = await sendPasswordResetForUser({
      userId: accepted.userId,
      name: 'Invitada Notif',
      email: invitedEmail,
      resetUrl: 'http://localhost:3000/reset-direct',
      expiresInMinutes: 30,
    });
    expect(direct).toBeUndefined();
    expect((await deliveriesFor('password_reset')).length).toBe(2);

    const emitted = await emitPasswordReset(db(), {
      organizationId: adminCtx.organizationId,
      userId: accepted.userId,
      name: 'Invitada Notif',
      email: invitedEmail,
      resetUrl: 'http://localhost:3000/reset-emitted',
    });
    expect(emitted.queued).toBe(1);
  });
});

describe('inbox, ownership and API routes', () => {
  it('scopes inbox queries/reads to the owner and exposes unread counts', async () => {
    const memberA = await makeMember();
    const memberB = await makeMember();
    const recipient = (member: Awaited<ReturnType<typeof makeMember>>) => ({
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: null,
      locale: 'es-CO',
    });
    await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient(memberA)],
      data: { title: 'Para A 1', body: 'Primero.' },
    });
    await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient(memberA)],
      data: { title: 'Para A 2', body: 'Segundo.' },
    });
    await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient(memberB)],
      data: { title: 'Para B', body: 'Solo B.' },
    });

    const listA = await listNotifications(memberA.ctx!, {}, { page: 1, pageSize: 1 });
    expect(listA.total).toBe(2);
    expect(listA.items).toHaveLength(1);
    expect(listA.items[0]!.userId).toBe(memberA.user!.id);
    expect(listA.unreadCount).toBe(2);
    expect((await listNotifications(memberB.ctx!)).total).toBe(1);
    expect(await getUnreadNotificationCount(adminCtx.organizationId, memberA.user!.id)).toBe(2);
    // Org isolation: a notification row in another organization is invisible.
    const otherOrg = await createOrganization('otro-notif', 'Otro Notif');
    await db().insert(notifications).values({
      organizationId: otherOrg.id,
      userId: memberA.user!.id,
      eventKey: 'announcement',
      category: 'announcements',
      title: 'De otra organización',
      body: 'No debe verse.',
    });
    expect((await listNotifications(memberA.ctx!)).total).toBe(2);

    const bRow = (await listNotifications(memberB.ctx!)).items[0]!;
    const aRows = (await listNotifications(memberA.ctx!)).items;
    await expect(markNotificationRead(memberA.ctx!, bRow.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(markNotificationRead(memberB.ctx!, 'not-a-uuid')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const read = await markNotificationRead(memberA.ctx!, aRows[0]!.id);
    expect(read.readAt).toBeInstanceOf(Date);
    const reread = await markNotificationRead(memberA.ctx!, aRows[0]!.id);
    expect(reread.readAt?.getTime()).toBe(read.readAt?.getTime());
    expect((await listNotifications(memberA.ctx!)).unreadCount).toBe(1);
    expect((await listNotifications(memberA.ctx!, { unreadOnly: true })).total).toBe(1);
    expect(await markAllNotificationsRead(memberA.ctx!)).toEqual({ updated: 1 });
    expect((await listNotifications(memberA.ctx!)).unreadCount).toBe(0);
    expect(await markAllNotificationsRead(memberA.ctx!)).toEqual({ updated: 0 });
    // Member B's inbox is untouched.
    expect((await listNotifications(memberB.ctx!)).unreadCount).toBe(1);
  });

  it('serves notifications, preferences and delivery log endpoints with auth and permission checks', async () => {
    const member = await makeMember({ email: 'api.notif.member@club.test' });
    const recipient = {
      userId: member.user!.id,
      name: member.fullName,
      email: member.email,
      phone: null,
      locale: 'es-CO',
    };
    await notify(db(), adminCtx, {
      eventKey: 'announcement',
      recipients: [recipient],
      data: { title: 'Aviso API', body: 'Cuerpo del aviso.', link: '/dashboard' },
    });
    const memberCookie = (await signInAs('api.notif.member@club.test', PASSWORD)).cookie;
    const adminCreds = seedAdminCredentials();
    const adminCookie = (await signInAs(adminCreds.email, adminCreds.password)).cookie;
    const financeCookie = (await signInAs('finance.notif@club.test', PASSWORD)).cookie;

    const request = (
      path: string,
      options: { cookie?: string; method?: string; body?: unknown } = {},
    ) =>
      new Request(`${BASE}${path}`, {
        method: options.method ?? 'GET',
        headers: {
          ...(options.cookie ? { cookie: options.cookie } : {}),
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });

    // Unauthenticated → 401.
    expect((await listNotificationsRoute(request('/api/v1/notifications'))).status).toBe(401);
    expect((await preferencesGetRoute(request('/api/v1/notification-preferences'))).status).toBe(
      401,
    );

    // List + unread count as the member.
    const listResponse = await listNotificationsRoute(
      request('/api/v1/notifications', { cookie: memberCookie }),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      data: { items: Array<{ id: string; title: string }>; unreadCount: number };
      meta: { total: number };
    };
    expect(listBody.data.items).toHaveLength(1);
    expect(listBody.data.items[0]!.title).toBe('Aviso API');
    expect(listBody.data.unreadCount).toBe(1);
    expect(listBody.meta.total).toBe(1);
    const notificationId = listBody.data.items[0]!.id;

    const countResponse = await unreadCountRoute(
      request('/api/v1/notifications/unread-count', { cookie: memberCookie }),
    );
    expect(await countResponse.json()).toMatchObject({ data: { unreadCount: 1 } });

    // Mark one read then all read.
    const readResponse = await markReadRoute(
      request(`/api/v1/notifications/${notificationId}/read`, {
        method: 'POST',
        cookie: memberCookie,
      }),
      { params: Promise.resolve({ id: notificationId }) },
    );
    expect(readResponse.status).toBe(200);
    expect(
      (
        await unreadCountRoute(
          request('/api/v1/notifications/unread-count', { cookie: memberCookie }),
        )
      ).status,
    ).toBe(200);
    const afterRead = await unreadCountRoute(
      request('/api/v1/notifications/unread-count', { cookie: memberCookie }),
    );
    expect(await afterRead.json()).toMatchObject({ data: { unreadCount: 0 } });
    const readAllResponse = await markAllReadRoute(
      request('/api/v1/notifications/read-all', { method: 'POST', cookie: memberCookie }),
    );
    expect(await readAllResponse.json()).toMatchObject({ data: { updated: 0 } });
    // Another user's notification id → 404.
    const missingResponse = await markReadRoute(
      request(`/api/v1/notifications/${notificationId}/read`, {
        method: 'POST',
        cookie: adminCookie,
      }),
      { params: Promise.resolve({ id: notificationId }) },
    );
    expect(missingResponse.status).toBe(404);

    // Preferences: GET/PUT for the member; finance lacks notifications:manage_own.
    const prefsResponse = await preferencesGetRoute(
      request('/api/v1/notification-preferences', { cookie: memberCookie }),
    );
    expect(prefsResponse.status).toBe(200);
    expect(
      ((await prefsResponse.json()) as { data: { preferences: unknown[] } }).data.preferences,
    ).toHaveLength(20);
    const putResponse = await preferencesPutRoute(
      request('/api/v1/notification-preferences', {
        method: 'PUT',
        cookie: memberCookie,
        body: { preferences: [{ category: 'announcements', channel: 'email', enabled: false }] },
      }),
    );
    expect(putResponse.status).toBe(200);
    const putBody = (await putResponse.json()) as {
      data: { preferences: Array<{ category: string; channel: string; enabled: boolean }> };
    };
    expect(
      putBody.data.preferences.find((p) => p.category === 'announcements' && p.channel === 'email')
        ?.enabled,
    ).toBe(false);
    expect(
      (
        await preferencesPutRoute(
          request('/api/v1/notification-preferences', {
            method: 'PUT',
            cookie: memberCookie,
            body: { preferences: [{ category: 'billing', channel: 'email', enabled: false }] },
          }),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await preferencesPutRoute(
          request('/api/v1/notification-preferences', {
            method: 'PUT',
            cookie: memberCookie,
            body: { preferences: [] },
          }),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await preferencesGetRoute(
          request('/api/v1/notification-preferences', { cookie: financeCookie }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await preferencesPutRoute(
          request('/api/v1/notification-preferences', {
            method: 'PUT',
            cookie: financeCookie,
            body: {
              preferences: [{ category: 'announcements', channel: 'email', enabled: false }],
            },
          }),
        )
      ).status,
    ).toBe(403);

    // Delivery log: admin only, includes provider readiness and counts.
    const deliveriesResponse = await deliveriesRoute(
      request('/api/v1/notification-deliveries', { cookie: adminCookie }),
    );
    expect(deliveriesResponse.status).toBe(200);
    const deliveriesBody = (await deliveriesResponse.json()) as {
      data: {
        items: unknown[];
        counts: Record<string, number>;
        providers: { email: { configured: boolean }; whatsapp: { configured: boolean } };
      };
    };
    expect(deliveriesBody.data.items.length).toBeGreaterThanOrEqual(2);
    expect(deliveriesBody.data.counts.sent).toBeGreaterThanOrEqual(1);
    expect(deliveriesBody.data.providers.email.configured).toBe(true);
    expect(
      (await deliveriesRoute(request('/api/v1/notification-deliveries', { cookie: memberCookie })))
        .status,
    ).toBe(403);
    expect(
      (await deliveriesRoute(request('/api/v1/notification-deliveries', { cookie: financeCookie })))
        .status,
    ).toBe(403);
  });
});
