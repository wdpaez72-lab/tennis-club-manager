import { processBillingJob, processSubscriptionStatusJob } from '@/modules/finance/billing';
import { processWompiReconcileJob } from '@/modules/finance/wompi';
import { processNotificationDispatchJob } from '@/modules/notifications/dispatch';
import {
  processBookingReminderJob,
  processInvoiceDueSoonJob,
  processInvoiceOverdueJob,
} from '@/modules/notifications/reminders';
import { processWaitlistExpiryJob } from '@/modules/scheduling/enrollments';
import type { Job } from './service';

export interface JobHandlerContext {
  workerId: string;
}

export type JobHandler = (job: Job, context: JobHandlerContext) => Promise<void>;

function payloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * Registry of background job handlers. Producers enqueue jobs inside the same
 * transaction as the domain change (outbox): billing, subscription status,
 * Wompi reconciliation, notification dispatch/reminders, invoice reminder
 * sweeps and waitlist offer expiry. Handlers are idempotent because jobs retry
 * with exponential backoff (`failJob`).
 */
export const jobHandlers: Record<string, JobHandler> = {
  'system.ping': async (job) => {
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.ping',
        jobId: job.id,
        organizationId: job.organizationId,
      }),
    );
  },
  /**
   * Nightly/manual billing: generates invoices for subscriptions due by their
   * `next_invoice_date`, sweeps open charges due by the run date and records a
   * `billing_runs` row for staff review. Idempotent (dedupe keys + run lock).
   */
  'billing.run': async (job) => {
    const payload = (job.payload ?? {}) as { asOfDate?: string };
    const run = await processBillingJob(job.organizationId, payload);
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.billing.run',
        jobId: job.id,
        organizationId: job.organizationId,
        billingRunId: run.id,
        invoicesCreatedCount: run.invoicesCreatedCount,
        totalBilledCents: run.totalBilledCents,
      }),
    );
  },
  /** Derive grace/suspended/expired subscription statuses from overdue invoices. */
  'subscription.status': async (job) => {
    const payload = (job.payload ?? {}) as { asOfDate?: string };
    const result = await processSubscriptionStatusJob(job.organizationId, payload);
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.subscription.status',
        jobId: job.id,
        organizationId: job.organizationId,
        changed: result.changed,
        grace: result.grace,
        suspended: result.suspended,
        expired: result.expired,
      }),
    );
  },
  /**
   * Notification outbox dispatcher: sends due external deliveries (or the
   * explicit delivery ids of a retry job) and records sent/skipped/failed/dead
   * outcomes with retry backoff.
   */
  'notification.dispatch': async (job) => {
    const payload = job.payload ?? {};
    const summary = await processNotificationDispatchJob(job.organizationId, payload);
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.notification.dispatch',
        jobId: job.id,
        organizationId: job.organizationId,
        ...summary,
      }),
    );
  },
  /**
   * Upcoming booking/session reminders: notifies bookings and enrolled members
   * starting within `reminder_lead_hours` (dedupe keys make reruns idempotent).
   */
  'booking.reminder': async (job) => {
    const payload = job.payload ?? {};
    const asOf = payloadString(payload, 'now');
    const result = await processBookingReminderJob(job.organizationId, {
      now: asOf ? new Date(asOf) : undefined,
    });
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.booking.reminder',
        jobId: job.id,
        organizationId: job.organizationId,
        ...result,
      }),
    );
  },
  /** Payment-due-soon reminders for open invoices due within the next few days. */
  'invoice.due_soon': async (job) => {
    const payload = job.payload ?? {};
    const result = await processInvoiceDueSoonJob(job.organizationId, {
      asOfDate: payloadString(payload, 'asOfDate'),
    });
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.invoice.due_soon',
        jobId: job.id,
        organizationId: job.organizationId,
        ...result,
      }),
    );
  },
  /** Mark past-due open invoices `overdue` (audited) and notify their members. */
  'invoice.overdue': async (job) => {
    const payload = job.payload ?? {};
    const result = await processInvoiceOverdueJob(job.organizationId, {
      asOfDate: payloadString(payload, 'asOfDate'),
    });
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.invoice.overdue',
        jobId: job.id,
        organizationId: job.organizationId,
        ...result,
      }),
    );
  },
  /**
   * Expire overdue waitlist offers, notify the expired member and promote the
   * next waiting entry. Safe to run every few minutes: already-expired offers
   * are skipped idempotently.
   */
  'waitlist.expire_offers': async (job) => {
    const result = await processWaitlistExpiryJob(job.organizationId);
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.waitlist.expire_offers',
        jobId: job.id,
        organizationId: job.organizationId,
        expired: result.expired,
        offered: result.offered,
      }),
    );
  },
  /**
   * Wompi reconciliation: polls the gateway for pending/created transactions
   * older than WOMPI_RECONCILE_AGE_MINUTES and applies the same idempotent
   * transition as the webhook (catches missed deliveries).
   */
  'wompi.reconcile': async (job) => {
    const result = await processWompiReconcileJob(job.organizationId);
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'job.wompi.reconcile',
        jobId: job.id,
        organizationId: job.organizationId,
        ...result,
      }),
    );
  },
};
