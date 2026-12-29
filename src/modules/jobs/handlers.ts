import { processBillingJob, processSubscriptionStatusJob } from '@/modules/finance/billing';
import { processWompiReconcileJob } from '@/modules/finance/wompi';
import { processWaitlistExpiryJob } from '@/modules/scheduling/enrollments';
import type { Job } from './service';

export interface JobHandlerContext {
  workerId: string;
}

export type JobHandler = (job: Job, context: JobHandlerContext) => Promise<void>;

/**
 * Registry of background job handlers. Later phases register their handlers
 * here (`billing.run`, `notification.dispatch`, `booking.reminder`,
 * `waitlist.expire_offers`, `wompi.reconcile`, `invoice.overdue`).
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
   * Phase 1 invitation outbox hook. Email transport is wired in Phase 6; until
   * then the job records the pending invitation delivery and staff share the
   * copyable link from the invitations screen. The invitation URL embeds a
   * single-use token, so it is never written to logs.
   */
  'notification.invitation': async (job) => {
    const payload = (job.payload ?? {}) as {
      invitationId?: string;
      to?: string;
      kind?: string;
      template?: string;
    };
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.invitation.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        invitationId: payload.invitationId,
        to: payload.to,
        kind: payload.kind,
        template: payload.template ?? 'invitation',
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
   * Phase 2 notification outbox stubs. Email/WhatsApp/SMS transports and
   * templates arrive in Phase 6; until then the job logs the pending delivery
   * without exposing member contact data beyond ids.
   */
  'notification.invoice_issued': async (job) => {
    const payload = (job.payload ?? {}) as {
      invoiceId?: string;
      memberId?: string;
      number?: string;
      totalCents?: number;
      template?: string;
    };
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.invoice_issued.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        invoiceId: payload.invoiceId,
        memberId: payload.memberId,
        number: payload.number,
        totalCents: payload.totalCents,
        template: payload.template ?? 'invoice_issued',
      }),
    );
  },
  'notification.payment_receipt': async (job) => {
    const payload = (job.payload ?? {}) as {
      paymentId?: string;
      memberId?: string;
      receiptNumber?: string;
      amountCents?: number;
      template?: string;
    };
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.payment_receipt.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        paymentId: payload.paymentId,
        memberId: payload.memberId,
        receiptNumber: payload.receiptNumber,
        amountCents: payload.amountCents,
        template: payload.template ?? 'payment_receipt',
      }),
    );
  },
  /**
   * Expire overdue waitlist offers and promote the next waiting entry. Safe to
   * run every few minutes: already-expired offers are skipped idempotently.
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
  /** Phase 3 scheduling notification outbox stubs (transport/templates arrive in Phase 6). */
  'notification.enrollment_confirmed': async (job) => {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.enrollment_confirmed.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        enrollmentId: payload.enrollmentId,
        memberId: payload.memberId,
        programId: payload.programId,
        template: payload.template ?? 'enrollment_confirmed',
      }),
    );
  },
  'notification.waitlist_offer': async (job) => {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.waitlist_offer.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        entryId: payload.entryId,
        memberId: payload.memberId,
        programId: payload.programId,
        expiresAt: payload.expiresAt,
        template: payload.template ?? 'waitlist_offer',
      }),
    );
  },
  'notification.booking_confirmed': async (job) => {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.booking_confirmed.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        bookingId: payload.bookingId,
        memberId: payload.memberId,
        kind: payload.kind,
        template: payload.template ?? 'booking_confirmed',
      }),
    );
  },
  'notification.booking_cancelled': async (job) => {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    console.info(
      JSON.stringify({
        level: 'info',
        msg: 'notification.booking_cancelled.pending_transport',
        jobId: job.id,
        organizationId: job.organizationId,
        bookingId: payload.bookingId,
        memberId: payload.memberId,
        late: payload.late,
        template: payload.template ?? 'booking_cancelled',
      }),
    );
  },
};
