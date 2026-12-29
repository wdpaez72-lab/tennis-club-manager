import { processBillingJob, processSubscriptionStatusJob } from '@/modules/finance/billing';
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
};
