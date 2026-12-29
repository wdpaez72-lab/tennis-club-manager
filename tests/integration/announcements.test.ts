import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { POST as sendAnnouncementRoute } from '@/app/api/v1/announcements/[id]/send/route';
import { POST as previewAnnouncementRoute } from '@/app/api/v1/announcements/preview/route';
import {
  GET as listAnnouncementsRoute,
  POST as createAnnouncementRoute,
} from '@/app/api/v1/announcements/route';
import { GET as deliveriesRoute } from '@/app/api/v1/notification-deliveries/route';
import {
  announcements,
  auditLogs,
  jobs,
  memberGuardians,
  members,
  notificationDeliveries,
  notifications,
  users,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { createMember } from '@/modules/members/service';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import {
  setChannelProvidersForTesting,
  type EmailProvider,
  type OutboundEmail,
} from '@/modules/notifications/channels';
import { processNotificationDispatchJob } from '@/modules/notifications/dispatch';
import {
  createAnnouncement,
  getAnnouncement,
  listAnnouncements,
  previewAnnouncementAudience,
  sendAnnouncement,
} from '@/modules/notifications/announcements';
import {
  getNotificationPreferencesForUser,
  updateNotificationPreferences,
} from '@/modules/notifications/service';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { enrollMember } from '@/modules/scheduling/enrollments';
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
  return buildOrgContext({ user, session: { id: `session-ann-${user.id}` } });
}

class FakeEmailProvider implements EmailProvider {
  readonly name = 'fake-email';
  sent: OutboundEmail[] = [];
  checkReadiness() {
    return { configured: true as const };
  }
  async send(message: OutboundEmail) {
    this.sent.push(message);
    return { providerMessageId: `fake-ann-${this.sent.length}` };
  }
}

let adminCtx: OrgContext;
let managerCtx: OrgContext;
let financeCtx: OrgContext;
let frontDeskCtx: OrgContext;
let coachCtx: OrgContext;
let anaCtx: OrgContext;
let brunoCtx: OrgContext;
let guardianCtx: OrgContext;
let email: FakeEmailProvider;
let today: string;
let anaMemberId: string;
let juniorMemberId: string;
let silentMemberId: string;
let programId: string;

async function makeUser(emailAddress: string, name: string, role: string) {
  const user = await createUser({ name, email: emailAddress });
  await assignRole(user.id, adminCtx.organizationId, role);
  return {
    user: { id: user.id, name: user.name, email: user.email },
    ctx: await ctxFor({ id: user.id, name: user.name, email: user.email }),
  };
}

async function makeMemberAccount(firstName: string, lastName: string, emailAddress: string) {
  const member = await createMember(adminCtx, {
    firstName,
    lastName,
    birthDate: '1990-06-15',
    email: emailAddress,
    documentNumber: `ANN-${firstName}-${Date.now()}`,
  });
  const account = await makeUser(emailAddress, `${firstName} ${lastName}`, 'member');
  await db().update(members).set({ userId: account.user.id }).where(eq(members.id, member.id));
  return { member, ...account };
}

const audienceRows = () =>
  db().select().from(notifications).where(eq(notifications.eventKey, 'announcement'));

beforeEach(async () => {
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [adminRow] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await ctxFor({ id: adminRow!.id, name: adminRow!.name, email: adminRow!.email });
  const manager = await makeUser('manager.ann@club.test', 'Ge Anuncios', 'club_manager');
  managerCtx = manager.ctx;
  financeCtx = (await makeUser('finance.ann@club.test', 'Fi Anuncios', 'finance')).ctx;
  frontDeskCtx = (await makeUser('frontdesk.ann@club.test', 'Re Anuncios', 'front_desk')).ctx;
  coachCtx = (await makeUser('coach.ann@club.test', 'Co Anuncios', 'coach')).ctx;
  const ana = await makeMemberAccount('Ana', 'Anuncios', 'ana.ann@club.test');
  anaCtx = ana.ctx;
  anaMemberId = ana.member.id;
  const bruno = await makeMemberAccount('Bruno', 'Anuncios', 'bruno.ann@club.test');
  brunoCtx = bruno.ctx;

  // Junior member without an account, reached through a linked guardian user.
  const junior = await createMember(adminCtx, {
    firstName: 'Lucía',
    lastName: 'Anuncios',
    birthDate: '2014-05-10',
    documentNumber: `ANN-JR-${Date.now()}`,
  });
  juniorMemberId = junior.id;
  const guardian = await makeUser('guardian.ann@club.test', 'Gloria Anuncios', 'member');
  guardianCtx = guardian.ctx;
  await db().insert(memberGuardians).values({
    organizationId: adminCtx.organizationId,
    memberId: junior.id,
    guardianUserId: guardian.user.id,
    guardianEmail: guardian.user.email,
    relationship: 'Madre',
  });

  // Member without account, email, or guardians → resolves to nobody.
  const silent = await createMember(adminCtx, {
    firstName: 'Sin',
    lastName: 'Contacto',
    birthDate: '1990-01-01',
    documentNumber: `ANN-SILENT-${Date.now()}`,
  });
  silentMemberId = silent.id;

  today = getDateKeyInTimeZone(new Date(), TZ);
  const program = await createProgram(adminCtx, {
    kind: 'group_class',
    name: 'Clase Anuncios',
    capacity: 5,
    priceCents: 0,
    billingCadence: 'monthly',
    startDate: today,
    endDate: addDaysToDateOnly(today, 10),
    recurrenceWeekday: weekdayOfDate(today),
    startTime: '09:00',
    endTime: '10:00',
    waitlistEnabled: false,
  });
  programId = program.id;
  await enrollMember(adminCtx, { programId: program.id, memberId: anaMemberId });

  email = new FakeEmailProvider();
  setChannelProvidersForTesting({ email });
});

afterEach(() => {
  setChannelProvidersForTesting(null);
});

afterAll(async () => {
  await closeDb();
});

describe('announcements: audiences, drafts and fan-out', () => {
  it('resolves and previews audiences (all, roles, programs, members) and enforces permissions', async () => {
    const previewAll = await previewAnnouncementAudience(managerCtx, { audience: { all: true } });
    // admin, manager, finance, front desk, coach, ana, bruno, guardian = 8 users with roles
    expect(previewAll.recipientCount).toBe(8);
    expect(previewAll.sampleNames.length).toBe(5);
    expect(
      previewAll.sampleNames.every((name) => typeof name === 'string' && name.length > 0),
    ).toBe(true);

    expect(
      (await previewAnnouncementAudience(managerCtx, { audience: { roles: ['coach'] } }))
        .recipientCount,
    ).toBe(1);
    expect(
      (await previewAnnouncementAudience(managerCtx, { audience: { roles: ['member'] } }))
        .recipientCount,
    ).toBe(3);
    expect(
      (
        await previewAnnouncementAudience(managerCtx, {
          audience: { roles: ['member', 'finance'] },
        })
      ).recipientCount,
    ).toBe(4);
    // Dedupe: a user holding multiple listed roles is counted once (admin holds every role).
    expect(
      (
        await previewAnnouncementAudience(adminCtx, {
          audience: { roles: ['admin', 'club_manager', 'finance'] },
        })
      ).recipientCount,
    ).toBe(3);

    expect(
      (await previewAnnouncementAudience(managerCtx, { audience: { memberIds: [anaMemberId] } }))
        .recipientCount,
    ).toBe(1);
    // A junior member is reached through the linked guardian.
    const guardianPreview = await previewAnnouncementAudience(managerCtx, {
      audience: { memberIds: [juniorMemberId] },
    });
    expect(guardianPreview.recipientCount).toBe(1);
    expect(guardianPreview.sampleNames).toEqual(['Gloria Anuncios']);
    // Member without account/email/guardians reaches nobody.
    expect(
      (
        await previewAnnouncementAudience(managerCtx, {
          audience: { memberIds: [silentMemberId] },
        })
      ).recipientCount,
    ).toBe(0);
    // Program audience = active enrollments + their guardians (Ana enrolled).
    expect(
      (await previewAnnouncementAudience(managerCtx, { audience: { programIds: [programId] } }))
        .recipientCount,
    ).toBe(1);
    // Selectors are OR-ed and deduped: coach + ana = 2.
    expect(
      (
        await previewAnnouncementAudience(managerCtx, {
          audience: { roles: ['coach'], memberIds: [anaMemberId] },
        })
      ).recipientCount,
    ).toBe(2);

    // Permissions: only club-wide staff with announcements:send (admin, club_manager).
    for (const outsider of [financeCtx, frontDeskCtx, coachCtx, anaCtx]) {
      await expect(
        previewAnnouncementAudience(outsider, { audience: { all: true } }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
    // Validation: at least one selector and valid identifiers.
    await expect(previewAnnouncementAudience(managerCtx, { audience: {} })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      previewAnnouncementAudience(managerCtx, { audience: { memberIds: ['nope'] } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      previewAnnouncementAudience(managerCtx, { audience: { roles: ['superuser' as never] } }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Preview is read-only: nothing persisted.
    expect(await db().select().from(announcements)).toHaveLength(0);
    expect(await audienceRows()).toHaveLength(0);
    expect(
      await db()
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.templateKey, 'announcement')),
    ).toHaveLength(0);
  });

  it('creates audited drafts, fans out on send respecting audience and preferences, and blocks duplicate sends', async () => {
    const draft = await createAnnouncement(managerCtx, {
      title: 'Cierre de canchas',
      body: 'El sábado estaremos en mantenimiento de 8:00 a 12:00.',
      audience: { roles: ['member'] },
    });
    expect(draft).toMatchObject({
      organizationId: adminCtx.organizationId,
      status: 'draft',
      recipientCount: 3,
      sentAt: null,
      createdByUserId: managerCtx.user.id,
    });
    const [createAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'announcement.create'), eq(auditLogs.entityId, draft.id)));
    expect(createAudit).toBeTruthy();
    expect(createAudit?.actorUserId).toBe(managerCtx.user.id);
    expect(await audienceRows()).toHaveLength(0);

    const listed = await listAnnouncements(managerCtx, { page: 1, pageSize: 10 });
    expect(listed.total).toBe(1);
    expect(listed.items[0]).toMatchObject({ id: draft.id, createdByName: 'Ge Anuncios' });
    const detail = await getAnnouncement(adminCtx, draft.id);
    expect(detail.title).toBe('Cierre de canchas');
    await expect(getAnnouncement(frontDeskCtx, draft.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getAnnouncement(financeCtx, draft.id)).rejects.toBeInstanceOf(ForbiddenError);

    // Ana opts out of announcements via in-app + email before the send.
    await updateNotificationPreferences(anaCtx, [
      { category: 'announcements', channel: 'in_app', enabled: false },
      { category: 'announcements', channel: 'email', enabled: false },
    ]);

    const sent = await sendAnnouncement(managerCtx, draft.id);
    expect(sent.announcement).toMatchObject({
      status: 'sent',
      recipientCount: 3,
      createdAt: draft.createdAt,
    });
    expect(sent.announcement.sentAt).toBeInstanceOf(Date);
    expect(sent.notify).toMatchObject({
      recipientCount: 3,
      notificationsCreated: 2, // Ana opted out of in-app; Bruno + guardian get inbox rows
      queued: 2,
      skipped: 2,
    });

    // Inbox rows go only to recipients who did not opt out (Bruno + guardian).
    const rows = await audienceRows();
    expect(rows.map((row) => row.userId).sort()).toEqual(
      [brunoCtx.user.id, guardianCtx.user.id].sort(),
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        category: 'announcements',
        title: 'Cierre de canchas',
        body: 'El sábado estaremos en mantenimiento de 8:00 a 12:00.',
        readAt: null,
      });
      expect(row.data).toMatchObject({
        announcementId: draft.id,
        organizationName: 'Club de Tenis',
      });
    }
    // Staff users are not in the `member` audience and received nothing.
    expect(
      rows.some((row) => row.userId === adminCtx.user.id || row.userId === financeCtx.user.id),
    ).toBe(false);

    const deliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.templateKey, 'announcement'));
    const byUser = new Map<string, string[]>();
    for (const delivery of deliveries) {
      const list = byUser.get(delivery.userId!) ?? [];
      list.push(`${delivery.channel}:${delivery.status}`);
      byUser.set(delivery.userId!, list.sort());
    }
    expect(byUser.get(anaCtx.user.id)).toEqual(['email:skipped', 'in_app:skipped']);
    expect(byUser.get(brunoCtx.user.id)).toEqual(['email:queued', 'in_app:sent']);
    expect(byUser.get(guardianCtx.user.id)).toEqual(['email:queued', 'in_app:sent']);
    const optOutRows = deliveries.filter((row) => row.userId === anaCtx.user.id);
    expect(
      optOutRows.every((row) => row.lastError === 'Desactivado por preferencia del usuario.'),
    ).toBe(true);
    expect(optOutRows.every((row) => row.notificationId === null)).toBe(true);

    // One dispatch job carries the two queued email deliveries.
    const dispatchJobs = await db()
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.organizationId, adminCtx.organizationId),
          eq(jobs.type, 'notification.dispatch'),
        ),
      );
    expect(dispatchJobs).toHaveLength(1);
    const queuedIds = deliveries.filter((row) => row.status === 'queued').map((row) => row.id);
    expect(queuedIds).toHaveLength(2);
    expect((dispatchJobs[0]!.payload as { deliveryIds: string[] }).deliveryIds.sort()).toEqual(
      queuedIds.sort(),
    );
    expect(dispatchJobs[0]!.dedupeKey).toBe(`dispatch:announcement:${draft.id}`);

    // Sending audit records counts.
    const [sendAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'announcement.send'), eq(auditLogs.entityId, draft.id)));
    expect(sendAudit?.actorUserId).toBe(managerCtx.user.id);
    expect((sendAudit?.diff as { after?: { recipientCount?: number } }).after?.recipientCount).toBe(
      3,
    );

    // Dispatch delivers exactly the two queued emails.
    const summary = await processNotificationDispatchJob(
      adminCtx.organizationId,
      dispatchJobs[0]!.payload as Record<string, unknown>,
    );
    expect(summary).toMatchObject({ processed: 2, sent: 2 });
    expect(email.sent.map((message) => message.to).sort()).toEqual(
      ['bruno.ann@club.test', 'guardian.ann@club.test'].sort(),
    );
    expect(email.sent[0]!.subject).toBe('Cierre de canchas — Club de Tenis');
    expect(email.sent[0]!.text).toContain('mantenimiento de 8:00 a 12:00');
    expect(email.sent[0]!.text).toContain('— Club de Tenis');

    // Duplicate sends are rejected and change nothing.
    await expect(sendAnnouncement(managerCtx, draft.id)).rejects.toBeInstanceOf(ConflictError);
    expect(await audienceRows()).toHaveLength(2);
    expect(email.sent).toHaveLength(2);

    // Empty audience drafts cannot be sent (and stay drafts).
    const empty = await createAnnouncement(managerCtx, {
      title: 'Sin destinatarios',
      body: 'Nadie debería recibir esto.',
      audience: { memberIds: [silentMemberId] },
    });
    expect(empty.recipientCount).toBe(0);
    await expect(sendAnnouncement(managerCtx, empty.id)).rejects.toBeInstanceOf(ValidationError);
    const [stillDraft] = await db()
      .select()
      .from(announcements)
      .where(eq(announcements.id, empty.id));
    expect(stillDraft?.status).toBe('draft');
    await expect(sendAnnouncement(financeCtx, empty.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(sendAnnouncement(managerCtx, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('isolates announcements per organization', async () => {
    const otherOrg = await createOrganization('otro-anuncios', 'Otro Anuncios');
    const [foreign] = await db()
      .insert(announcements)
      .values({
        organizationId: otherOrg.id,
        title: 'Anuncio ajeno',
        body: 'No debe verse en el club principal.',
        audience: { all: true },
        status: 'draft',
      })
      .returning();

    const listed = await listAnnouncements(managerCtx);
    expect(listed.items.some((row) => row.id === foreign!.id)).toBe(false);
    await expect(getAnnouncement(managerCtx, foreign!.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(sendAnnouncement(managerCtx, foreign!.id)).rejects.toBeInstanceOf(NotFoundError);
    // Even a crafted id from another org cannot be sent from the default club.
    const own = await createAnnouncement(managerCtx, {
      title: 'Propio',
      body: 'Solo del club principal.',
      audience: { all: true },
    });
    await expect(getAnnouncement(managerCtx, own.id)).resolves.toMatchObject({ id: own.id });
    const ownDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.organizationId, otherOrg.id));
    expect(ownDeliveries).toHaveLength(0);
  });
});

describe('announcements API and notification preferences', () => {
  function request(
    path: string,
    options: { cookie?: string; method?: string; body?: unknown } = {},
  ) {
    return new Request(`${BASE}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  }

  it('serves preview/create/list/send and the admin delivery log with permission checks', async () => {
    const managerCookie = (await signInAs('manager.ann@club.test', PASSWORD)).cookie;
    const financeCookie = (await signInAs('finance.ann@club.test', PASSWORD)).cookie;
    const memberCookie = (await signInAs('bruno.ann@club.test', PASSWORD)).cookie;
    const adminCreds = seedAdminCredentials();
    const adminCookie = (await signInAs(adminCreds.email, adminCreds.password)).cookie;

    // Unauthenticated → 401.
    expect((await listAnnouncementsRoute(request('/api/v1/announcements'))).status).toBe(401);
    expect(
      (
        await previewAnnouncementRoute(
          request('/api/v1/announcements/preview', {
            method: 'POST',
            body: { audience: { all: true } },
          }),
        )
      ).status,
    ).toBe(401);

    // Preview.
    const previewResponse = await previewAnnouncementRoute(
      request('/api/v1/announcements/preview', {
        method: 'POST',
        cookie: managerCookie,
        body: { audience: { roles: ['member'] } },
      }),
    );
    expect(previewResponse.status).toBe(200);
    expect(await previewResponse.json()).toMatchObject({
      data: { preview: { recipientCount: 3 } },
    });
    expect(
      (
        await previewAnnouncementRoute(
          request('/api/v1/announcements/preview', {
            method: 'POST',
            cookie: financeCookie,
            body: { audience: { all: true } },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await previewAnnouncementRoute(
          request('/api/v1/announcements/preview', {
            method: 'POST',
            cookie: managerCookie,
            body: { audience: {} },
          }),
        )
      ).status,
    ).toBe(422);

    // Create draft (validation errors → 422).
    const invalidCreate = await createAnnouncementRoute(
      request('/api/v1/announcements', {
        method: 'POST',
        cookie: managerCookie,
        body: { title: 'x', body: '', audience: { all: true } },
      }),
    );
    expect(invalidCreate.status).toBe(422);
    const createResponse = await createAnnouncementRoute(
      request('/api/v1/announcements', {
        method: 'POST',
        cookie: managerCookie,
        body: {
          title: 'Torneo de fin de año',
          body: 'Inscripciones abiertas hasta el viernes.',
          audience: { roles: ['member'] },
        },
      }),
    );
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as {
      data: { announcement: { id: string; status: string } };
    };
    expect(created.data.announcement).toMatchObject({ status: 'draft' });
    const announcementId = created.data.announcement.id;
    expect(
      (
        await createAnnouncementRoute(
          request('/api/v1/announcements', {
            method: 'POST',
            cookie: memberCookie,
            body: { title: 'No permitido', body: 'Sin permiso.', audience: { all: true } },
          }),
        )
      ).status,
    ).toBe(403);

    // List as manager vs member.
    const listResponse = await listAnnouncementsRoute(
      request('/api/v1/announcements', { cookie: managerCookie }),
    );
    expect(listResponse.status).toBe(200);
    expect(await listResponse.json()).toMatchObject({
      data: { items: [{ id: announcementId, status: 'draft' }] },
      meta: { total: 1 },
    });
    expect(
      (await listAnnouncementsRoute(request('/api/v1/announcements', { cookie: memberCookie })))
        .status,
    ).toBe(403);

    // Send then duplicate send → 409.
    const sendResponse = await sendAnnouncementRoute(
      request(`/api/v1/announcements/${announcementId}/send`, {
        method: 'POST',
        cookie: managerCookie,
      }),
      { params: Promise.resolve({ id: announcementId }) },
    );
    expect(sendResponse.status).toBe(200);
    const sentBody = (await sendResponse.json()) as {
      data: {
        announcement: { status: string; recipientCount: number };
        notify: { notificationsCreated: number };
      };
    };
    expect(sentBody.data.announcement).toMatchObject({ status: 'sent', recipientCount: 3 });
    expect(sentBody.data.notify.notificationsCreated).toBe(3);
    const again = await sendAnnouncementRoute(
      request(`/api/v1/announcements/${announcementId}/send`, {
        method: 'POST',
        cookie: managerCookie,
      }),
      { params: Promise.resolve({ id: announcementId }) },
    );
    expect(again.status).toBe(409);
    expect(
      (
        await sendAnnouncementRoute(
          request('/api/v1/announcements/missing/send', { method: 'POST', cookie: managerCookie }),
          { params: Promise.resolve({ id: 'missing' }) },
        )
      ).status,
    ).toBe(404);

    // Members read the resulting inbox row through the notifications API.
    const { GET: inboxRoute } = await import('@/app/api/v1/notifications/route');
    const inbox = await inboxRoute(request('/api/v1/notifications', { cookie: memberCookie }));
    expect(inbox.status).toBe(200);
    expect(await inbox.json()).toMatchObject({
      data: {
        unreadCount: 1,
        items: [
          { eventKey: 'announcement', title: 'Torneo de fin de año', category: 'announcements' },
        ],
      },
    });

    // Delivery log: admin only.
    const log = await deliveriesRoute(
      request('/api/v1/notification-deliveries?channel=email&status=queued', {
        cookie: adminCookie,
      }),
    );
    expect(log.status).toBe(200);
    const logBody = (await log.json()) as {
      data: {
        items: unknown[];
        counts: Record<string, number>;
        providers: { email: { configured: boolean } };
      };
      meta: { total: number };
    };
    expect(logBody.meta.total).toBeGreaterThanOrEqual(3);
    expect(
      logBody.data.items.every((item) => (item as { channel: string }).channel === 'email'),
    ).toBe(true);
    expect(logBody.data.providers.email.configured).toBe(true);
    expect(
      (await deliveriesRoute(request('/api/v1/notification-deliveries', { cookie: managerCookie })))
        .status,
    ).toBe(403);
    expect(
      (await deliveriesRoute(request('/api/v1/notification-deliveries', { cookie: financeCookie })))
        .status,
    ).toBe(403);

    // Preferences API for the guardian (member role) still reflects defaults; Bruna's own PUT persists.
    const prefs = await getNotificationPreferencesForUser(
      adminCtx.organizationId,
      brunoCtx.user.id,
    );
    const pref = (channel: string) =>
      prefs.preferences.find(
        (entry) => entry.category === 'announcements' && entry.channel === channel,
      )?.enabled;
    expect(pref('in_app')).toBe(true);
    expect(pref('email')).toBe(true);
    expect(pref('whatsapp')).toBe(false);
    expect(pref('sms')).toBe(false);
  });
});
