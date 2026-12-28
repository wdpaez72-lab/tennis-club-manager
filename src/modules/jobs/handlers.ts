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
};
