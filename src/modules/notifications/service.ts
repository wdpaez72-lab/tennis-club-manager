import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import {
  notificationDeliveries,
  notificationPreferences,
  notifications,
  users,
  type Notification,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid } from '@/lib/validation';
import { enqueueJob } from '@/modules/jobs/service';
import { getOrganizationSettings } from '@/modules/organizations/settings';
import type { OrganizationSettings } from '@/modules/organizations/context';
import { checkExternalChannel } from './channels';
import {
  buildPreferenceMatrix,
  decideChannel,
  getEffectivePreference,
  isPreferenceEditable,
  preferenceKey,
  type PreferenceEntry,
  type PreferenceMap,
} from './preferences';
import type { NotificationRecipient } from './recipients';
import { renderNotificationTemplate, resolveTemplateLocale } from './templates/es-CO';
import {
  DELIVERY_STATUSES,
  EXTERNAL_CHANNELS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  type ExternalChannel,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationEventKey,
} from './types';

export const DEFAULT_DELIVERY_MAX_ATTEMPTS = 5;
export const PREFERENCE_OFF_MESSAGE = 'Desactivado por preferencia del usuario.';

export interface NotificationActor {
  organizationId: string;
  settings?: Pick<
    OrganizationSettings,
    'name' | 'locale' | 'timezone' | 'currency' | 'notificationChannels'
  >;
  user?: { id: string | null } | null;
}

export function getAppBaseUrl(): string {
  const env = getServerEnv();
  return (env.APP_URL ?? env.BETTER_AUTH_URL).replace(/\/$/, '');
}

export interface NotifyInput {
  eventKey: NotificationEventKey;
  recipients: readonly NotificationRecipient[];
  /** Template variables shared by every recipient (formatted Spanish labels + relative `link`). */
  data?: Record<string, unknown>;
  /** Base idempotency key: scoped per recipient/channel for inbox rows and deliveries. */
  dedupeKey?: string | null;
  /** When the external deliveries become due (defaults to now). */
  scheduledAt?: Date;
  maxAttempts?: number;
  /** Skip creating an in-app inbox row (e.g. invitation/reset emails before an account exists). */
  skipInApp?: boolean;
}

export interface NotifyResult {
  recipientCount: number;
  notificationsCreated: number;
  deliveriesCreated: number;
  queued: number;
  skipped: number;
  jobsEnqueued: number;
}

const ORG_CHANNEL_KEYS: Record<
  NotificationChannel,
  keyof OrganizationSettings['notificationChannels']
> = {
  in_app: 'inApp',
  email: 'email',
  whatsapp: 'whatsapp',
  sms: 'sms',
};

function recipientIdentity(recipient: NotificationRecipient): string {
  if (recipient.userId) return `user:${recipient.userId}`;
  if (recipient.email) return `email:${recipient.email.toLowerCase()}`;
  return `phone:${recipient.phone ?? 'unknown'}`;
}

/**
 * Core notification engine. MUST be called inside the caller's DB transaction
 * when reacting to a domain change: inbox rows, delivery rows and the
 * `notification.dispatch` job are persisted atomically with the business
 * mutation (outbox pattern).
 *
 * For every unique recipient:
 * - renders the in-app template and inserts the inbox row (deduped per
 *   user when `dedupeKey` is given; a duplicate skips deliveries too);
 * - records an `in_app` delivery marked `sent`;
 * - evaluates every external channel (email, WhatsApp, SMS) against org
 *   channel toggles, category essentiality, recipient preferences/consent,
 *   contact availability and provider readiness: queued for the worker, or
 *   recorded as `skipped` with a visible Spanish reason;
 * - enqueues one `notification.dispatch` job for the newly queued deliveries.
 */
export async function notify(
  executor: DbExecutor,
  actor: NotificationActor,
  input: NotifyInput,
): Promise<NotifyResult> {
  const event = NOTIFICATION_EVENTS[input.eventKey];
  if (!event) throw new ValidationError(`Evento de notificación desconocido: ${input.eventKey}`);
  const settings =
    actor.settings ?? (await getOrganizationSettings(actor.organizationId, executor));
  const organizationId = actor.organizationId;
  const now = new Date();
  const scheduledAt = input.scheduledAt ?? now;
  const maxAttempts = Math.max(1, input.maxAttempts ?? DEFAULT_DELIVERY_MAX_ATTEMPTS);
  const baseUrl = getAppBaseUrl();
  const result: NotifyResult = {
    recipientCount: 0,
    notificationsCreated: 0,
    deliveriesCreated: 0,
    queued: 0,
    skipped: 0,
    jobsEnqueued: 0,
  };

  // Unique recipients (by linked user, else email, else phone).
  const uniqueRecipients = new Map<string, NotificationRecipient>();
  for (const recipient of input.recipients) {
    const key = recipientIdentity(recipient);
    if (!uniqueRecipients.has(key)) uniqueRecipients.set(key, recipient);
  }
  if (uniqueRecipients.size === 0) return result;

  const userIds = [
    ...new Set(
      [...uniqueRecipients.values()]
        .map((recipient) => recipient.userId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const preferenceRows = userIds.length
    ? await executor
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, organizationId),
            inArray(notificationPreferences.userId, userIds),
            eq(notificationPreferences.category, event.category),
          ),
        )
    : [];
  const preferencesByUser = new Map<string, PreferenceMap>();
  for (const row of preferenceRows) {
    const map = preferencesByUser.get(row.userId) ?? {};
    map[preferenceKey(row.category, row.channel)] = row.enabled;
    preferencesByUser.set(row.userId, map);
  }

  const queuedDeliveryIds: string[] = [];
  const orgChannels = settings.notificationChannels;

  const recordSkippedDelivery = async (values: {
    notificationId: string | null;
    recipient: NotificationRecipient;
    channel: NotificationChannel;
    locale: string;
    data: Record<string, unknown>;
    dedupeKey: string;
    reason: string;
    contact: string | null;
  }): Promise<void> => {
    const inserted = await executor
      .insert(notificationDeliveries)
      .values({
        organizationId,
        notificationId: values.notificationId,
        userId: values.recipient.userId,
        channel: values.channel,
        recipient:
          values.contact ??
          values.recipient.email ??
          values.recipient.phone ??
          values.recipient.userId ??
          'sin-contacto',
        templateKey: event.template,
        locale: values.locale,
        status: 'skipped',
        attempts: 0,
        maxAttempts,
        lastError: values.reason,
        data: values.data,
        dedupeKey: values.dedupeKey,
        scheduledAt,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [notificationDeliveries.organizationId, notificationDeliveries.dedupeKey],
      })
      .returning({ id: notificationDeliveries.id });
    if (inserted[0]) {
      result.deliveriesCreated += 1;
      result.skipped += 1;
    }
  };

  for (const recipient of uniqueRecipients.values()) {
    result.recipientCount += 1;
    const locale = resolveTemplateLocale(recipient.locale ?? settings.locale);
    const rawData = input.data ?? {};
    const rawLink = typeof rawData.link === 'string' && rawData.link ? rawData.link : null;
    const explicitActionUrl =
      typeof rawData.actionUrl === 'string' && rawData.actionUrl ? rawData.actionUrl : null;
    const actionUrl =
      explicitActionUrl ??
      (rawLink ? (rawLink.startsWith('http') ? rawLink : `${baseUrl}${rawLink}`) : '');
    const fullData: Record<string, unknown> = {
      organizationName: settings.name,
      recipientName: recipient.name,
      ...rawData,
      ...(actionUrl ? { actionUrl } : {}),
    };
    const recipientBaseKey = input.dedupeKey
      ? `${input.dedupeKey}:${recipientIdentity(recipient)}`
      : randomUUID();
    const preferences = recipient.userId ? preferencesByUser.get(recipient.userId) : undefined;

    // 1. In-app inbox row + `in_app` delivery record.
    let notificationId: string | null = null;
    if (!input.skipInApp && recipient.userId) {
      const inAppEnabled = orgChannels[ORG_CHANNEL_KEYS.in_app];
      const decision = decideChannel({
        category: event.category,
        channel: 'in_app',
        essential: event.essential,
        orgEnabled: inAppEnabled,
        preference: getEffectivePreference(preferences, event.category, 'in_app'),
      });
      if (decision === 'create') {
        const rendered = renderNotificationTemplate(event.template, 'in_app', fullData, locale);
        const inserted = await executor
          .insert(notifications)
          .values({
            organizationId,
            userId: recipient.userId,
            eventKey: input.eventKey,
            category: event.category,
            title: rendered.title,
            body: rendered.body,
            data: fullData,
            dedupeKey: input.dedupeKey ? recipientBaseKey : null,
            createdAt: now,
          })
          .onConflictDoNothing({
            target: [notifications.organizationId, notifications.userId, notifications.dedupeKey],
          })
          .returning({ id: notifications.id });
        const created = inserted[0];
        if (!created) {
          // Duplicate event for this recipient: the first delivery already
          // created every channel row, so do not enqueue anything again.
          continue;
        }
        notificationId = created.id;
        result.notificationsCreated += 1;
        const inAppDelivery = await executor
          .insert(notificationDeliveries)
          .values({
            organizationId,
            notificationId,
            userId: recipient.userId,
            channel: 'in_app',
            recipient: recipient.userId,
            templateKey: event.template,
            locale,
            status: 'sent',
            attempts: 0,
            maxAttempts,
            data: fullData,
            dedupeKey: `${recipientBaseKey}:in_app`,
            scheduledAt: now,
            sentAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({
            target: [notificationDeliveries.organizationId, notificationDeliveries.dedupeKey],
          })
          .returning({ id: notificationDeliveries.id });
        if (inAppDelivery[0]) result.deliveriesCreated += 1;
      } else if (decision === 'skip_preference') {
        await recordSkippedDelivery({
          notificationId: null,
          recipient,
          channel: 'in_app',
          locale,
          data: fullData,
          dedupeKey: `${recipientBaseKey}:in_app`,
          reason: PREFERENCE_OFF_MESSAGE,
          contact: recipient.userId,
        });
      }
    }

    // 2. External channels (email, WhatsApp, SMS).
    for (const channel of EXTERNAL_CHANNELS) {
      const decision = decideChannel({
        category: event.category,
        channel,
        essential: event.essential,
        orgEnabled: orgChannels[ORG_CHANNEL_KEYS[channel]],
        preference: getEffectivePreference(preferences, event.category, channel),
      });
      if (decision === 'omit') continue;
      const contact = channel === 'email' ? recipient.email : recipient.phone;
      const dedupeKey = `${recipientBaseKey}:${channel}`;
      if (decision === 'skip_preference') {
        await recordSkippedDelivery({
          notificationId,
          recipient,
          channel,
          locale,
          data: fullData,
          dedupeKey,
          reason: PREFERENCE_OFF_MESSAGE,
          contact,
        });
        continue;
      }
      if (!contact) {
        await recordSkippedDelivery({
          notificationId,
          recipient,
          channel,
          locale,
          data: fullData,
          dedupeKey,
          reason:
            channel === 'email'
              ? 'Sin correo electrónico registrado.'
              : 'Sin número de teléfono registrado.',
          contact: null,
        });
        continue;
      }
      const readiness = checkExternalChannel(channel);
      if (!readiness.configured) {
        await recordSkippedDelivery({
          notificationId,
          recipient,
          channel,
          locale,
          data: fullData,
          dedupeKey,
          reason: readiness.reason ?? `${readiness.provider} no configurado.`,
          contact,
        });
        continue;
      }
      const inserted = await executor
        .insert(notificationDeliveries)
        .values({
          organizationId,
          notificationId,
          userId: recipient.userId,
          channel,
          recipient: contact,
          templateKey: event.template,
          locale,
          status: 'queued',
          attempts: 0,
          maxAttempts,
          data: fullData,
          dedupeKey,
          scheduledAt,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: [notificationDeliveries.organizationId, notificationDeliveries.dedupeKey],
        })
        .returning({ id: notificationDeliveries.id });
      const created = inserted[0];
      if (created) {
        result.deliveriesCreated += 1;
        result.queued += 1;
        queuedDeliveryIds.push(created.id);
      }
    }
  }

  if (queuedDeliveryIds.length > 0) {
    await enqueueJob(executor, {
      organizationId,
      type: 'notification.dispatch',
      payload: { deliveryIds: queuedDeliveryIds },
      dedupeKey: input.dedupeKey ? `dispatch:${input.dedupeKey}` : `dispatch:${randomUUID()}`,
      runAt: scheduledAt,
    });
    result.jobsEnqueued = 1;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Inbox queries
// ---------------------------------------------------------------------------

export interface NotificationOwner {
  organizationId: string;
  user: { id: string | null };
}

function requireUserId(ctx: NotificationOwner): string {
  if (!ctx.user?.id) throw new ForbiddenError('No tienes una cuenta asociada a esta sesión.');
  return ctx.user.id;
}

export async function getUnreadNotificationCount(
  organizationId: string,
  userId: string,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const [row] = await executor
    .select({ value: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.organizationId, organizationId),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    );
  return Number(row?.value ?? 0);
}

export interface NotificationListResult {
  items: Notification[];
  total: number;
  unreadCount: number;
  page: number;
  pageSize: number;
}

/** List the caller's own inbox rows (newest first) + total unread count. */
export async function listNotifications(
  ctx: NotificationOwner,
  filters: { unreadOnly?: boolean } = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<NotificationListResult> {
  const userId = requireUserId(ctx);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const conditions: SQL[] = [
    eq(notifications.organizationId, ctx.organizationId),
    eq(notifications.userId, userId),
  ];
  if (filters.unreadOnly) conditions.push(isNull(notifications.readAt));
  const where = and(...conditions);
  const [totalRow] = await executor.select({ value: count() }).from(notifications).where(where);
  const rows = await executor
    .select()
    .from(notifications)
    .where(where)
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const unreadCount = await getUnreadNotificationCount(ctx.organizationId, userId, executor);
  return {
    items: rows,
    total: Number(totalRow?.value ?? 0),
    unreadCount,
    page,
    pageSize,
  };
}

/** Mark one of the caller's own notifications as read (idempotent). */
export async function markNotificationRead(
  ctx: NotificationOwner,
  notificationId: string,
): Promise<Notification> {
  const userId = requireUserId(ctx);
  if (!isUuid(notificationId))
    throw new NotFoundError('No se encontró la notificación solicitada.');
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.organizationId, ctx.organizationId),
          eq(notifications.userId, userId),
        ),
      )
      .limit(1);
    if (!existing) throw new NotFoundError('No se encontró la notificación solicitada.');
    if (existing.readAt) return existing;
    const [updated] = await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, existing.id),
          eq(notifications.organizationId, ctx.organizationId),
          eq(notifications.userId, userId),
        ),
      )
      .returning();
    return updated ?? existing;
  });
}

/** Mark every unread notification of the caller as read. */
export async function markAllNotificationsRead(
  ctx: NotificationOwner,
): Promise<{ updated: number }> {
  const userId = requireUserId(ctx);
  const updated = await getDb()
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.organizationId, ctx.organizationId),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });
  return { updated: updated.length };
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export async function getNotificationPreferencesForUser(
  organizationId: string,
  userId: string,
  executor: DbExecutor = getDb(),
): Promise<{ preferences: PreferenceEntry[]; overrides: PreferenceMap }> {
  const rows = await executor
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.organizationId, organizationId),
        eq(notificationPreferences.userId, userId),
      ),
    );
  const overrides: PreferenceMap = {};
  for (const row of rows) {
    overrides[preferenceKey(row.category, row.channel)] = row.enabled;
  }
  return { preferences: buildPreferenceMatrix(overrides), overrides };
}

/** Read the caller's effective preference matrix (requires `notifications:manage_own`). */
export async function getNotificationPreferences(
  ctx: NotificationOwner & { permissions: readonly string[] },
): Promise<{ preferences: PreferenceEntry[] }> {
  if (!ctx.permissions.includes('notifications:manage_own')) {
    throw new ForbiddenError(
      'No tienes permisos para gestionar tus preferencias de notificación.',
      {
        code: 'FORBIDDEN',
        details: { permission: 'notifications:manage_own' },
      },
    );
  }
  const userId = requireUserId(ctx);
  const { preferences } = await getNotificationPreferencesForUser(
    ctx.organizationId,
    userId,
    getDb(),
  );
  return { preferences };
}

export interface PreferenceUpdate {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
}

/**
 * Update the caller's notification preferences (requires `notifications:manage_own`).
 * Essential categories keep in-app + email locked on; only WhatsApp/SMS consent
 * can change there. Unknown category/channel pairs and attempts to disable a
 * locked channel are rejected with a 422.
 */
export async function updateNotificationPreferences(
  ctx: NotificationOwner & { permissions: readonly string[] },
  updates: readonly PreferenceUpdate[],
): Promise<{ preferences: PreferenceEntry[] }> {
  if (!ctx.permissions.includes('notifications:manage_own')) {
    throw new ForbiddenError(
      'No tienes permisos para gestionar tus preferencias de notificación.',
      {
        code: 'FORBIDDEN',
        details: { permission: 'notifications:manage_own' },
      },
    );
  }
  const userId = requireUserId(ctx);
  const deduped = new Map<string, PreferenceUpdate>();
  for (const update of updates) {
    if (
      !(NOTIFICATION_CATEGORIES as readonly string[]).includes(update.category) ||
      !(NOTIFICATION_CHANNELS as readonly string[]).includes(update.channel)
    ) {
      throw new ValidationError('La preferencia de notificación no es válida.', [
        { path: 'preferences', message: 'Categoría o canal de notificación no válido.' },
      ]);
    }
    if (!isPreferenceEditable(update.category, update.channel) && !update.enabled) {
      throw new ValidationError(
        'Las notificaciones esenciales siempre se envían por la aplicación y por correo electrónico.',
        [{ path: `${update.category}.${update.channel}`, message: 'Canal obligatorio.' }],
      );
    }
    if (!isPreferenceEditable(update.category, update.channel)) continue;
    deduped.set(preferenceKey(update.category, update.channel), update);
  }

  return getDb().transaction(async (tx) => {
    const now = new Date();
    for (const update of deduped.values()) {
      await tx
        .insert(notificationPreferences)
        .values({
          organizationId: ctx.organizationId,
          userId,
          category: update.category,
          channel: update.channel,
          enabled: update.enabled,
          consentSource: 'settings',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.organizationId,
            notificationPreferences.userId,
            notificationPreferences.category,
            notificationPreferences.channel,
          ],
          set: { enabled: update.enabled, consentSource: 'settings', updatedAt: now },
        });
    }
    const rows = await tx
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, ctx.organizationId),
          eq(notificationPreferences.userId, userId),
        ),
      );
    const overrides: PreferenceMap = {};
    for (const row of rows) overrides[preferenceKey(row.category, row.channel)] = row.enabled;
    return { preferences: buildPreferenceMatrix(overrides) };
  });
}

// ---------------------------------------------------------------------------
// Admin delivery log
// ---------------------------------------------------------------------------

export interface NotificationDeliveryListResult {
  items: Array<typeof notificationDeliveries.$inferSelect & { recipientName: string | null }>;
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
}

export async function listNotificationDeliveries(
  ctx: NotificationOwner & { permissions: readonly string[]; roles?: readonly string[] },
  query: Record<string, unknown> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<NotificationDeliveryListResult> {
  if (!ctx.permissions.includes('settings:manage') || !ctx.user?.id) {
    throw new ForbiddenError('No tienes permisos para consultar el registro de entregas.', {
      code: 'FORBIDDEN',
      details: { permission: 'settings:manage' },
    });
  }
  const channelParam = typeof query.channel === 'string' ? query.channel : '';
  const channel = (NOTIFICATION_CHANNELS as readonly string[]).includes(channelParam)
    ? (channelParam as NotificationChannel)
    : undefined;
  const statusParam = typeof query.status === 'string' ? query.status : '';
  const status = (DELIVERY_STATUSES as readonly string[]).includes(statusParam)
    ? (statusParam as (typeof DELIVERY_STATUSES)[number])
    : undefined;
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const conditions: SQL[] = [eq(notificationDeliveries.organizationId, ctx.organizationId)];
  if (channel) conditions.push(eq(notificationDeliveries.channel, channel));
  if (status) conditions.push(eq(notificationDeliveries.status, status));
  const where = and(...conditions);

  const [totalRow] = await executor
    .select({ value: count() })
    .from(notificationDeliveries)
    .where(where);
  const rows = await executor
    .select({ delivery: notificationDeliveries, recipientName: users.name })
    .from(notificationDeliveries)
    .leftJoin(users, eq(users.id, notificationDeliveries.userId))
    .where(where)
    .orderBy(desc(notificationDeliveries.createdAt), desc(notificationDeliveries.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const countRows = await executor
    .select({ status: notificationDeliveries.status, value: count() })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.organizationId, ctx.organizationId))
    .groupBy(notificationDeliveries.status);
  const counts: Record<string, number> = {};
  for (const row of countRows) counts[row.status] = Number(row.value ?? 0);

  return {
    items: rows.map((row) => ({ ...row.delivery, recipientName: row.recipientName ?? null })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
    counts,
  };
}

export type { ExternalChannel };
