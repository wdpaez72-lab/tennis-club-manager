import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './organizations';
import { attachments } from './storage';

export const expenseCategoryEnum = pgEnum('expense_category', [
  'facilities',
  'maintenance',
  'utilities',
  'equipment',
  'coaching',
  'marketing',
  'administration',
  'events',
  'other',
]);

export const expensePaymentMethodEnum = pgEnum('expense_payment_method', [
  'cash',
  'bank_transfer',
  'card',
  'other',
]);

/**
 * Club expense (money out). Managed by finance/admin (`expenses:manage`),
 * readable by roles with `expenses:view`. `attachmentId` points to a receipt
 * stored through the storage adapter; amounts are integer minor units.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    category: expenseCategoryEnum('category').notNull().default('other'),
    vendor: text('vendor').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('COP'),
    expenseDate: date('expense_date', { mode: 'string' }).notNull(),
    paymentMethod: expensePaymentMethodEnum('payment_method').notNull().default('cash'),
    reference: text('reference'),
    notes: text('notes'),
    attachmentId: uuid('attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('expenses_org_date_idx').on(table.organizationId, table.expenseDate),
    index('expenses_org_category_idx').on(table.organizationId, table.category),
    index('expenses_org_method_idx').on(table.organizationId, table.paymentMethod),
    check('expenses_amount_positive', sql`${table.amountCents} > 0`),
  ],
);

export type Expense = typeof expenses.$inferSelect;
