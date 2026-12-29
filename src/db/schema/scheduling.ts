import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { charges } from './finance';
import { members } from './members';
import { organizations } from './organizations';

/**
 * PostgreSQL `tstzrange` mapped as text. Inserts use `tstzrange(start, end, '[)')`
 * through SQL helpers so half-open occupancy intervals stay in UTC; selects
 * read the canonical text representation.
 */
export const tstzrange = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'tstzrange';
  },
});

export const facilityTypeEnum = pgEnum('facility_type', [
  'court',
  'field',
  'track',
  'room',
  'other',
]);
export const programKindEnum = pgEnum('program_kind', [
  'group_class',
  'clinic',
  'camp',
  'event',
  'private_lesson',
  'facility_reservation',
]);
export const programSessionStatusEnum = pgEnum('program_session_status', [
  'scheduled',
  'cancelled',
  'completed',
]);
export const enrollmentStatusEnum = pgEnum('enrollment_status', [
  'active',
  'cancelled',
  'completed',
]);
export const billingCadenceEnum = pgEnum('billing_cadence', [
  'one_time',
  'monthly',
  'term',
  'package',
]);
export const waitlistStatusEnum = pgEnum('waitlist_status', [
  'waiting',
  'offered',
  'accepted',
  'expired',
  'cancelled',
]);
export const bookingKindEnum = pgEnum('booking_kind', ['private_lesson', 'facility_reservation']);
export const bookingStatusEnum = pgEnum('booking_status', [
  'scheduled',
  'cancelled',
  'completed',
  'no_show',
]);
export const resourceTypeEnum = pgEnum('resource_type', ['facility', 'coach', 'member']);
export const blockSourceTypeEnum = pgEnum('block_source_type', [
  'program_session',
  'booking',
  'staff_block',
]);
export const attendanceStatusEnum = pgEnum('attendance_status', ['present', 'absent', 'late']);

/** Physical or bookable resource (tennis courts in v1; sport-agnostic). */
export const facilities = pgTable(
  'facilities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sportKey: text('sport_key').notNull().default('tennis'),
    facilityType: facilityTypeEnum('facility_type').notNull().default('court'),
    surface: text('surface'),
    indoor: boolean('indoor').notNull().default(false),
    hourlyFeeCents: integer('hourly_fee_cents').notNull().default(0),
    active: boolean('active').notNull().default(true),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('facilities_org_name_unique').on(table.organizationId, table.name),
    index('facilities_org_active_idx').on(table.organizationId, table.active),
    check('facilities_hourly_fee_non_negative', sql`${table.hourlyFeeCents} >= 0`),
  ],
);

/**
 * Offering template: group classes (recurring weekly sessions), clinics/camps/
 * events (daily sessions between start/end), private lesson pricing templates
 * and facility reservation rules. Sessions store the materialized calendar.
 */
export const programs = pgTable(
  'programs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: programKindEnum('kind').notNull().default('group_class'),
    sportKey: text('sport_key').notNull().default('tennis'),
    name: text('name').notNull(),
    description: text('description'),
    coachUserId: text('coach_user_id').references(() => users.id, { onDelete: 'set null' }),
    facilityId: uuid('facility_id').references(() => facilities.id, { onDelete: 'set null' }),
    capacity: integer('capacity'),
    priceCents: integer('price_cents').notNull().default(0),
    billingCadence: billingCadenceEnum('billing_cadence').notNull().default('one_time'),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    /** 0 = Sunday … 6 = Saturday in the organization timezone (group classes). */
    recurrenceWeekday: integer('recurrence_weekday'),
    /** Local organization times `HH:MM` used to materialize sessions. */
    startTime: text('start_time'),
    endTime: text('end_time'),
    bookingHorizonDays: integer('booking_horizon_days'),
    cancellationWindowHours: integer('cancellation_window_hours'),
    waitlistEnabled: boolean('waitlist_enabled').notNull().default(true),
    waitlistOfferExpiryHours: integer('waitlist_offer_expiry_hours'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('programs_org_kind_active_idx').on(table.organizationId, table.kind, table.active),
    index('programs_org_coach_idx').on(table.organizationId, table.coachUserId),
    check('programs_price_non_negative', sql`${table.priceCents} >= 0`),
    check('programs_capacity_positive', sql`${table.capacity} is null or ${table.capacity} >= 1`),
    check(
      'programs_date_range',
      sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`,
    ),
    check(
      'programs_weekday_range',
      sql`${table.recurrenceWeekday} is null or (${table.recurrenceWeekday} >= 0 and ${table.recurrenceWeekday} <= 6)`,
    ),
    check(
      'programs_policy_non_negative',
      sql`(${table.bookingHorizonDays} is null or ${table.bookingHorizonDays} >= 0) and (${table.cancellationWindowHours} is null or ${table.cancellationWindowHours} >= 0) and (${table.waitlistOfferExpiryHours} is null or ${table.waitlistOfferExpiryHours} >= 1)`,
    ),
  ],
);

/** Materialized occurrence of a program (individual sessions can be cancelled). */
export const programSessions = pgTable(
  'program_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    programId: uuid('program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'cascade' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    facilityId: uuid('facility_id').references(() => facilities.id, { onDelete: 'set null' }),
    coachUserId: text('coach_user_id').references(() => users.id, { onDelete: 'set null' }),
    capacity: integer('capacity'),
    status: programSessionStatusEnum('status').notNull().default('scheduled'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('program_sessions_program_start_unique').on(table.programId, table.startsAt),
    index('program_sessions_org_start_idx').on(table.organizationId, table.startsAt),
    index('program_sessions_org_coach_idx').on(table.organizationId, table.coachUserId),
    check('program_sessions_time_range', sql`${table.endsAt} > ${table.startsAt}`),
    check(
      'program_sessions_capacity_positive',
      sql`${table.capacity} is null or ${table.capacity} >= 1`,
    ),
  ],
);

/** Enrollment of a member in a program (price/cadence terms snapshotted). */
export const enrollments = pgTable(
  'enrollments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    programId: uuid('program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'restrict' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    enrolledByUserId: text('enrolled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: enrollmentStatusEnum('status').notNull().default('active'),
    billingCadence: billingCadenceEnum('billing_cadence').notNull().default('one_time'),
    priceCents: integer('price_cents').notNull().default(0),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    autoRenew: boolean('auto_renew').notNull().default(false),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledByUserId: text('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lateCancellation: boolean('late_cancellation').notNull().default(false),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('enrollments_active_member_program_unique')
      .on(table.organizationId, table.programId, table.memberId)
      .where(sql`${table.status} = 'active'`),
    index('enrollments_org_program_status_idx').on(
      table.organizationId,
      table.programId,
      table.status,
    ),
    index('enrollments_org_member_idx').on(table.organizationId, table.memberId),
    check('enrollments_price_non_negative', sql`${table.priceCents} >= 0`),
  ],
);

/** Ordered waitlist per program; an offered entry holds a seat until it expires. */
export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    programId: uuid('program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    status: waitlistStatusEnum('status').notNull().default('waiting'),
    offeredAt: timestamp('offered_at', { withTimezone: true }),
    offerExpiresAt: timestamp('offer_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('waitlist_entries_active_member_program_unique')
      .on(table.organizationId, table.programId, table.memberId)
      .where(sql`${table.status} in ('waiting', 'offered')`),
    index('waitlist_entries_org_program_status_idx').on(
      table.organizationId,
      table.programId,
      table.status,
      table.position,
    ),
    index('waitlist_entries_org_offered_idx').on(
      table.organizationId,
      table.status,
      table.offerExpiresAt,
    ),
  ],
);

/**
 * Court/facility reservation or private lesson. Physical occupancy lives in
 * `resource_blocks` (facility, coach and member), enforced by an exclusion
 * constraint; cancelling removes those rows so the slot can be rebooked.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: bookingKindEnum('kind').notNull(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    programId: uuid('program_id').references(() => programs.id, { onDelete: 'set null' }),
    coachUserId: text('coach_user_id').references(() => users.id, { onDelete: 'set null' }),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: bookingStatusEnum('status').notNull().default('scheduled'),
    priceCents: integer('price_cents').notNull().default(0),
    chargeId: uuid('charge_id').references(() => charges.id, { onDelete: 'set null' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledByUserId: text('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lateCancellation: boolean('late_cancellation').notNull().default(false),
    cancelReason: text('cancel_reason'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('bookings_org_starts_idx').on(table.organizationId, table.startsAt),
    index('bookings_org_member_idx').on(table.organizationId, table.memberId),
    index('bookings_org_member_starts_idx').on(
      table.organizationId,
      table.memberId,
      table.startsAt,
    ),
    index('bookings_org_facility_idx').on(table.organizationId, table.facilityId),
    check('bookings_price_non_negative', sql`${table.priceCents} >= 0`),
    check('bookings_time_range', sql`${table.endsAt} > ${table.startsAt}`),
  ],
);

/**
 * Unified occupancy intervals. Only active occupancy rows exist (released on
 * cancellation). The GiST exclusion constraint added in the migration
 * (`organization_id =, resource_type =, resource_id =, time_range &&`) is the
 * final arbiter against double bookings under concurrency.
 * `resource_id` is text because coaches are Better Auth users with opaque ids.
 */
export const resourceBlocks = pgTable(
  'resource_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    resourceType: resourceTypeEnum('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    timeRange: tstzrange('time_range').notNull(),
    sourceType: blockSourceTypeEnum('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('resource_blocks_org_source_idx').on(
      table.organizationId,
      table.sourceType,
      table.sourceId,
    ),
    index('resource_blocks_org_resource_idx').on(
      table.organizationId,
      table.resourceType,
      table.resourceId,
    ),
  ],
);

/** Staff block of a facility or coach (maintenance, holidays, private use). */
export const staffBlocks = pgTable(
  'staff_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    resourceType: resourceTypeEnum('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    reason: text('reason').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('staff_blocks_org_start_idx').on(table.organizationId, table.startsAt),
    check('staff_blocks_time_range', sql`${table.endsAt} > ${table.startsAt}`),
    check('staff_blocks_resource_type', sql`${table.resourceType} in ('facility', 'coach')`),
  ],
);

/** Attendance record per session and enrolled member (unique per pair). */
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    programSessionId: uuid('program_session_id')
      .notNull()
      .references(() => programSessions.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    status: attendanceStatusEnum('status').notNull(),
    markedByUserId: text('marked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('attendance_records_session_member_unique').on(
      table.programSessionId,
      table.memberId,
    ),
    index('attendance_records_org_session_idx').on(table.organizationId, table.programSessionId),
  ],
);
