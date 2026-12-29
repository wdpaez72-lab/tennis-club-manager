import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './organizations';

export const notificationCategoryEnum = pgEnum('notification_category', [
  'account',
  'billing',
  'scheduling',
  'waitlist',
  'announcements',
]);

export const notificationChannelEnum = pgEnum('notification_channel', [
  'in_app',
  'email',
  'whatsapp',
  'sms',
]);

export const notificationDeliveryStatusEnum = pgEnum('notification_delivery_status', [
  'queued',
  'sent',
  'failed',
  'skipped',
  'dead',
]);

export const announcementStatusEnum = pgEnum('announcement_status', ['draft', 'sending', 'sent']);

/** Audience selector of a staff announcement. Multiple selectors are OR-ed. */
export interface AnnouncementAudience {
  /** Every user holding a role in the organization. */
  all?: boolean;
  /** Users holding any of these role keys. */
  roles?: string[];
  /** Active enrollments (member + linked guardians) in these programs. */
  programIds?: string[];
  /** Specific members (member + linked guardians). */
  memberIds?: string[];
}

/**
 * In-app notification inbox row. One row per user and event; `dedupe_key` is
 * unique per (organization, user) so retried producers never duplicate inbox
 * entries. Tenant-owned.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventKey: text('event_key').notNull(),
    category: notificationCategoryEnum('category').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    data: jsonb('data')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    readAt: timestamp('read_at', { withTimezone: true }),
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notifications_org_user_created_idx').on(
      table.organizationId,
      table.userId,
      table.createdAt,
    ),
    index('notifications_org_user_read_idx').on(table.organizationId, table.userId, table.readAt),
    uniqueIndex('notifications_org_user_dedupe_unique').on(
      table.organizationId,
      table.userId,
      table.dedupeKey,
    ),
  ],
);

/**
 * Outbox delivery row per notification/channel. `in_app` rows are recorded as
 * `sent` at creation time; external channels are `queued` for the
 * `notification.dispatch` worker, or `skipped` immediately when the provider
 * is not configured / the recipient opted out. Tenant-owned.
 */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    notificationId: uuid('notification_id').references(() => notifications.id, {
      onDelete: 'set null',
    }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    channel: notificationChannelEnum('channel').notNull(),
    recipient: text('recipient').notNull(),
    templateKey: text('template_key').notNull(),
    locale: text('locale').notNull().default('es-CO'),
    status: notificationDeliveryStatusEnum('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lastError: text('last_error'),
    providerMessageId: text('provider_message_id'),
    data: jsonb('data')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    dedupeKey: text('dedupe_key').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notification_deliveries_org_dedupe_unique').on(
      table.organizationId,
      table.dedupeKey,
    ),
    index('notification_deliveries_org_status_scheduled_idx').on(
      table.organizationId,
      table.status,
      table.scheduledAt,
    ),
    index('notification_deliveries_org_channel_status_idx').on(
      table.organizationId,
      table.channel,
      table.status,
    ),
    index('notification_deliveries_org_created_idx').on(table.organizationId, table.createdAt),
    index('notification_deliveries_org_notification_idx').on(
      table.organizationId,
      table.notificationId,
    ),
  ],
);

/**
 * Per-user, per-category, per-channel preference / consent record. Missing
 * rows fall back to the defaults in `notifications/preferences.ts`.
 */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: notificationCategoryEnum('category').notNull(),
    channel: notificationChannelEnum('channel').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    consentSource: text('consent_source'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notification_preferences_org_user_category_channel_unique').on(
      table.organizationId,
      table.userId,
      table.category,
      table.channel,
    ),
    index('notification_preferences_org_user_idx').on(table.organizationId, table.userId),
  ],
);

/**
 * Staff announcement (title + body + audience selector). Created as `draft`,
 * then `sending` while fanning out notifications inside a transaction and
 * `sent` once all recipient notifications/deliveries are persisted.
 */
export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    audience: jsonb('audience')
      .$type<AnnouncementAudience>()
      .notNull()
      .default(sql`'{"all":true}'::jsonb`),
    status: announcementStatusEnum('status').notNull().default('draft'),
    recipientCount: integer('recipient_count').notNull().default(0),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('announcements_org_created_idx').on(table.organizationId, table.createdAt),
    index('announcements_org_status_idx').on(table.organizationId, table.status),
  ],
);

export type Notification = typeof notifications.$inferSelect;
export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type Announcement = typeof announcements.$inferSelect;
