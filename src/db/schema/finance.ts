import { sql } from 'drizzle-orm';
import {
  check,
  date,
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
import { members } from './members';
import { organizations } from './organizations';

export const chargeTypeEnum = pgEnum('charge_type', [
  'membership',
  'class_tuition',
  'private_lesson',
  'facility_fee',
  'one_off',
  'registration',
]);
export const chargeStatusEnum = pgEnum('charge_status', ['open', 'invoiced', 'cancelled']);
export const invoiceStatusEnum = pgEnum('invoice_status', [
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'overdue',
  'void',
]);
export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'bank_transfer', 'wompi']);
export const paymentStatusEnum = pgEnum('payment_status', [
  'pending',
  'confirmed',
  'failed',
  'void',
]);
export const billingRunTriggerEnum = pgEnum('billing_run_trigger', ['manual', 'scheduled']);
export const billingRunStatusEnum = pgEnum('billing_run_status', ['completed', 'failed']);

/**
 * Money owed by a member before it is grouped into an invoice. `dedupe_key`
 * is unique per organization so retries and re-runs are idempotent. Billable
 * modules call `createCharge` with a deterministic key.
 */
export const charges = pgTable(
  'charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    type: chargeTypeEnum('type').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    discountCents: integer('discount_cents').notNull().default(0),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** Generic billable source (`subscription`, `enrollment`, `booking`, `manual`…). */
    sourceType: text('source_type'),
    sourceId: uuid('source_id'),
    status: chargeStatusEnum('status').notNull().default('open'),
    dedupeKey: text('dedupe_key'),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('charges_org_dedupe_key_unique').on(table.organizationId, table.dedupeKey),
    index('charges_org_member_status_idx').on(table.organizationId, table.memberId, table.status),
    index('charges_org_status_due_idx').on(table.organizationId, table.status, table.dueDate),
    check('charges_amount_non_negative', sql`${table.amountCents} >= 0`),
    check(
      'charges_discount_range',
      sql`${table.discountCents} >= 0 and ${table.discountCents} <= ${table.amountCents}`,
    ),
  ],
);

/**
 * Numbered internal invoice. `number` is sequential per organization (allocated
 * from `document_sequences` under a row lock). Denominations are integer minor
 * units; `balance_cents` is kept in sync by `recalculateInvoice`.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    status: invoiceStatusEnum('status').notNull().default('draft'),
    currency: text('currency').notNull().default('COP'),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    balanceCents: integer('balance_cents').notNull().default(0),
    voidReason: text('void_reason'),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedByUserId: text('voided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invoices_org_number_unique').on(table.organizationId, table.number),
    index('invoices_org_member_status_idx').on(table.organizationId, table.memberId, table.status),
    index('invoices_org_status_due_idx').on(table.organizationId, table.status, table.dueDate),
    index('invoices_org_issue_date_idx').on(table.organizationId, table.issueDate),
    index('invoices_org_status_issue_idx').on(table.organizationId, table.status, table.issueDate),
    check(
      'invoices_totals_non_negative',
      sql`${table.subtotalCents} >= 0 and ${table.discountCents} >= 0 and ${table.totalCents} >= 0 and ${table.balanceCents} >= 0`,
    ),
  ],
);

/** Invoice line item; snapshots description, quantity and amounts from its charge/source. */
export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    chargeId: uuid('charge_id').references(() => charges.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitAmountCents: integer('unit_amount_cents').notNull(),
    discountCents: integer('discount_cents').notNull().default(0),
    lineTotalCents: integer('line_total_cents').notNull(),
    sourceType: text('source_type'),
    sourceId: uuid('source_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('invoice_lines_org_invoice_idx').on(table.organizationId, table.invoiceId),
    index('invoice_lines_org_charge_idx').on(table.organizationId, table.chargeId),
    index('invoice_lines_org_source_idx').on(
      table.organizationId,
      table.sourceType,
      table.sourceId,
    ),
    check('invoice_lines_quantity_positive', sql`${table.quantity} > 0`),
    check(
      'invoice_lines_amounts_valid',
      sql`${table.unitAmountCents} >= 0 and ${table.discountCents} >= 0 and ${table.lineTotalCents} >= 0`,
    ),
  ],
);

/**
 * Payment received from a member. `cash` is confirmed immediately; bank
 * transfers start `pending` until finance confirms them. `receipt_number` is
 * assigned sequentially per organization on confirmation. Unallocated
 * confirmed amount is the member's account credit.
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    /** Intended invoice when the payment was recorded against one; allocations are authoritative. */
    invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
    method: paymentMethodEnum('method').notNull(),
    status: paymentStatusEnum('status').notNull().default('pending'),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('COP'),
    reference: text('reference'),
    receiptNumber: text('receipt_number'),
    receivedByUserId: text('received_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedByUserId: text('confirmed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    notes: text('notes'),
    /** `manual` for cash/bank transfers recorded by staff; `wompi` for online gateway payments. */
    gateway: text('gateway').notNull().default('manual'),
    gatewayTransactionId: text('gateway_transaction_id'),
    checkoutReference: text('checkout_reference'),
    voidReason: text('void_reason'),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedByUserId: text('voided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payments_org_receipt_number_unique').on(table.organizationId, table.receiptNumber),
    uniqueIndex('payments_org_gateway_tx_unique').on(
      table.organizationId,
      table.gatewayTransactionId,
    ),
    index('payments_org_member_status_idx').on(table.organizationId, table.memberId, table.status),
    index('payments_org_status_idx').on(table.organizationId, table.status),
    index('payments_org_invoice_idx').on(table.organizationId, table.invoiceId),
    index('payments_org_paid_at_idx').on(table.organizationId, table.paidAt),
    check('payments_amount_positive', sql`${table.amountCents} > 0`),
  ],
);

/** Amount of a confirmed payment applied to an invoice. */
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    amountCents: integer('amount_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_allocations_payment_invoice_unique').on(table.paymentId, table.invoiceId),
    index('payment_allocations_org_payment_idx').on(table.organizationId, table.paymentId),
    index('payment_allocations_org_invoice_idx').on(table.organizationId, table.invoiceId),
    check('payment_allocations_amount_positive', sql`${table.amountCents} > 0`),
  ],
);

/**
 * Per-organization counters for human-readable document numbers. Allocation
 * inserts the row if missing and locks it with `FOR UPDATE` inside the same
 * transaction as the document insert, so concurrent transactions get distinct
 * sequential numbers.
 */
export const documentSequences = pgTable(
  'document_sequences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Sequence key, e.g. `invoice` or `receipt`. */
    type: text('type').notNull(),
    prefix: text('prefix').notNull(),
    nextNumber: integer('next_number').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('document_sequences_org_type_unique').on(table.organizationId, table.type),
    check('document_sequences_next_number_positive', sql`${table.nextNumber} >= 1`),
  ],
);

export interface BillingRunInvoiceSummary {
  invoiceId: string;
  number: string;
  memberId: string;
  memberName: string;
  totalCents: number;
  balanceCents: number;
}

export type BillingRun = typeof billingRuns.$inferSelect;

export interface BillingRunResult {
  dueSubscriptions: number;
  invoicesCreated: BillingRunInvoiceSummary[];
  subscriptionsAdvanced: number;
  subscriptionsExpired: number;
  skipped: Array<{ subscriptionId: string; memberName: string; reason: string }>;
  overdueInvoicesMarked: number;
}

/** Staff-reviewable record of each manual or scheduled billing run. */
export const billingRuns = pgTable(
  'billing_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    trigger: billingRunTriggerEnum('trigger').notNull(),
    status: billingRunStatusEnum('status').notNull(),
    asOfDate: date('as_of_date', { mode: 'string' }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    processedCount: integer('processed_count').notNull().default(0),
    invoicesCreatedCount: integer('invoices_created_count').notNull().default(0),
    skippedCount: integer('skipped_count').notNull().default(0),
    totalBilledCents: integer('total_billed_cents').notNull().default(0),
    errorMessage: text('error_message'),
    result: jsonb('result').$type<BillingRunResult | null>(),
    triggeredByUserId: text('triggered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('billing_runs_org_created_idx').on(table.organizationId, table.createdAt),
    check(
      'billing_runs_counts_non_negative',
      sql`${table.processedCount} >= 0 and ${table.invoicesCreatedCount} >= 0 and ${table.skippedCount} >= 0 and ${table.totalBilledCents} >= 0`,
    ),
  ],
);
