import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { members } from './members';
import { organizations } from './organizations';

export const billingPeriodEnum = pgEnum('billing_period', ['monthly', 'annual']);
export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'pending',
  'active',
  'grace',
  'suspended',
  'cancelled',
  'expired',
]);
export const discountTypeEnum = pgEnum('discount_type', ['percentage', 'fixed']);
export const discountScopeEnum = pgEnum('discount_scope', [
  'membership_plan',
  'program',
  'one_off',
]);
export const discountCategoryEnum = pgEnum('discount_category', ['promo', 'scholarship', 'other']);

/**
 * Membership plan offered by the club. Amounts are integer minor units (COP
 * centavos). Archived plans (`active = false`) stay referenced by historical
 * subscriptions and are hidden from new assignments.
 */
export const membershipPlans = pgTable(
  'membership_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    priceCents: integer('price_cents').notNull().default(0),
    currency: text('currency').notNull().default('COP'),
    billingPeriod: billingPeriodEnum('billing_period').notNull().default('monthly'),
    joiningFeeCents: integer('joining_fee_cents').notNull().default(0),
    /** Null falls back to the club-wide `organization_settings.grace_period_days`. */
    gracePeriodDays: integer('grace_period_days'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('membership_plans_org_name_unique').on(table.organizationId, table.name),
    index('membership_plans_org_active_idx').on(table.organizationId, table.active),
    check('membership_plans_price_non_negative', sql`${table.priceCents} >= 0`),
    check('membership_plans_joining_fee_non_negative', sql`${table.joiningFeeCents} >= 0`),
    check(
      'membership_plans_grace_period_range',
      sql`${table.gracePeriodDays} is null or (${table.gracePeriodDays} >= 0 and ${table.gracePeriodDays} <= 90)`,
    ),
  ],
);

/**
 * Links a member to a membership plan and drives recurring billing. Billing
 * schedules are anchored on `start_date` for the first invoice and renew on
 * `billing_day` (clamped to the last day of shorter months).
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => membershipPlans.id, { onDelete: 'restrict' }),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    billingDay: integer('billing_day').notNull(),
    status: subscriptionStatusEnum('status').notNull().default('pending'),
    nextInvoiceDate: date('next_invoice_date', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('subscriptions_org_member_idx').on(table.organizationId, table.memberId),
    index('subscriptions_org_status_next_idx').on(
      table.organizationId,
      table.status,
      table.nextInvoiceDate,
    ),
    check(
      'subscriptions_billing_day_range',
      sql`${table.billingDay} >= 1 and ${table.billingDay} <= 31`,
    ),
    check(
      'subscriptions_date_range',
      sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

/**
 * Discount catalog. `value` stores basis points (0–10000) for percentage
 * discounts and minor units (centavos) for fixed discounts; see
 * `src/lib/money.ts`. `planId` optionally narrows a membership-plan discount
 * to one plan.
 */
export const discounts = pgTable(
  'discounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    reason: text('reason').notNull(),
    type: discountTypeEnum('type').notNull(),
    value: integer('value').notNull(),
    scope: discountScopeEnum('scope').notNull().default('membership_plan'),
    planId: uuid('plan_id').references(() => membershipPlans.id, { onDelete: 'set null' }),
    category: discountCategoryEnum('category').notNull().default('other'),
    active: boolean('active').notNull().default(true),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('discounts_org_name_unique').on(table.organizationId, table.name),
    index('discounts_org_active_idx').on(table.organizationId, table.active),
    check('discounts_value_non_negative', sql`${table.value} >= 0`),
    check(
      'discounts_percentage_range',
      sql`${table.type} <> 'percentage' or ${table.value} <= 10000`,
    ),
  ],
);

/** Discounts applied to a subscription; recalculated on every renewal charge. */
export const subscriptionDiscounts = pgTable(
  'subscription_discounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    discountId: uuid('discount_id')
      .notNull()
      .references(() => discounts.id, { onDelete: 'restrict' }),
    appliedByUserId: text('applied_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('subscription_discounts_subscription_discount_unique').on(
      table.subscriptionId,
      table.discountId,
    ),
    index('subscription_discounts_org_subscription_idx').on(
      table.organizationId,
      table.subscriptionId,
    ),
    index('subscription_discounts_org_discount_idx').on(table.organizationId, table.discountId),
  ],
);
