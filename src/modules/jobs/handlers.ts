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
};
