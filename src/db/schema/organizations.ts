import { sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export type NotificationChannels = {
  inApp: boolean;
  email: boolean;
  whatsapp: boolean;
  sms: boolean;
  /** Reserved for the future mobile push adapter (Phase 0 keeps the seam). */
  push: boolean;
};

export const DEFAULT_NOTIFICATION_CHANNELS: NotificationChannels = {
  inApp: true,
  email: true,
  whatsapp: false,
  sms: false,
  push: false,
};

/**
 * A club / tenant. v1 seeds exactly one organization and never exposes org
 * switching, but every tenant-owned table carries `organization_id`.
 */
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('organizations_slug_unique').on(table.slug)],
);

/** 1:1 settings row per organization: branding, locale/currency/timezone and club rules. */
export const organizationSettings = pgTable('organization_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  logoUrl: text('logo_url'),
  contactEmail: text('contact_email'),
  contactPhone: text('contact_phone'),
  address: text('address'),
  locale: text('locale').notNull().default('es-CO'),
  currency: text('currency').notNull().default('COP'),
  timezone: text('timezone').notNull().default('America/Bogota'),
  enabledSports: jsonb('enabled_sports')
    .$type<string[]>()
    .notNull()
    .default(sql`'["tennis"]'::jsonb`),
  bookingHorizonDays: integer('booking_horizon_days').notNull().default(14),
  cancellationWindowHours: integer('cancellation_window_hours').notNull().default(24),
  waitlistOfferExpiryHours: integer('waitlist_offer_expiry_hours').notNull().default(24),
  /** Default booking slot length in minutes (used by the booking pickers). */
  slotMinutes: integer('slot_minutes').notNull().default(60),
  gracePeriodDays: integer('grace_period_days').notNull().default(5),
  /** How many hours before a booking/session the reminder notification is sent. */
  reminderLeadHours: integer('reminder_lead_hours').notNull().default(24),
  notificationChannels: jsonb('notification_channels')
    .$type<NotificationChannels>()
    .notNull()
    .default(sql`'{"inApp":true,"email":true,"whatsapp":false,"sms":false,"push":false}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Sport catalog per organization. Seeded with `tennis` in v1 so scheduling is
 * sport-agnostic from day one (facilities/programs reference `sport_key`).
 */
export const sports = pgTable(
  'sports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('sports_org_key_unique').on(table.organizationId, table.key)],
);
