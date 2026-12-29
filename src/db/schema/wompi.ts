import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { invoices, payments } from './finance';
import { members } from './members';
import { organizations } from './organizations';

export const wompiTransactionStatusEnum = pgEnum('wompi_transaction_status', [
  'created',
  'pending',
  'approved',
  'declined',
  'voided',
  'error',
]);

/**
 * Online checkout attempts for an invoice (Wompi Web Checkout). A transaction
 * starts as `created`, becomes `pending` once Wompi reports a transaction id,
 * and reaches a final state via the signed webhook, the return page lookup or
 * the reconciliation job. `payment_id` links the confirmed payment created when
 * an `approved` transaction matched the invoice balance; approved transactions
 * without a payment need staff review (`resolveWompiMismatch`).
 */
export const wompiTransactions = pgTable(
  'wompi_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    /** Unguessable reference shared with Wompi (unique per organization). */
    reference: text('reference').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('COP'),
    status: wompiTransactionStatusEnum('status').notNull().default('created'),
    wompiTransactionId: text('wompi_transaction_id'),
    checkoutUrl: text('checkout_url'),
    statusMessage: text('status_message'),
    payload: jsonb('payload').$type<Record<string, unknown> | null>(),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('wompi_transactions_org_reference_unique').on(
      table.organizationId,
      table.reference,
    ),
    // PostgreSQL treats NULLs as distinct, so only real gateway ids are unique.
    uniqueIndex('wompi_transactions_org_gateway_id_unique').on(
      table.organizationId,
      table.wompiTransactionId,
    ),
    index('wompi_transactions_org_invoice_idx').on(table.organizationId, table.invoiceId),
    index('wompi_transactions_org_created_idx').on(table.organizationId, table.createdAt),
    index('wompi_transactions_org_status_idx').on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    check('wompi_transactions_amount_positive', sql`${table.amountCents} > 0`),
  ],
);

/**
 * Raw gateway webhook deliveries kept for audit/debugging. `event_id` is the
 * provider event identity (Wompi event checksum) unique per provider so
 * duplicate deliveries are detected even before touching invoices.
 */
export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull().default('wompi'),
    eventId: text('event_id').notNull(),
    payload: jsonb('payload').$type<unknown>(),
    signatureValid: boolean('signature_valid').notNull().default(false),
    processingResult: text('processing_result'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('payment_webhook_events_provider_event_unique').on(table.provider, table.eventId),
    index('payment_webhook_events_received_idx').on(table.receivedAt),
  ],
);

export type WompiTransaction = typeof wompiTransactions.$inferSelect;
export type PaymentWebhookEvent = typeof paymentWebhookEvents.$inferSelect;
