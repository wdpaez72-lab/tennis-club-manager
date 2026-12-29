import { organizations } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { enqueueJob } from './service';

/**
 * Periodic job scheduler. The worker calls `enqueueDueScheduledJobs` on an
 * interval; per-organization dedupe keys bucketed in time guarantee that
 * multiple worker instances (or restarts) enqueue each periodic job at most
 * once per bucket:
 * - `waitlist.expire_offers` every 5 minutes;
 * - `booking.reminder` every 15 minutes;
 * - `invoice.due_soon` and `invoice.overdue` once per UTC day (the handlers
 *   resolve the organization-local date themselves).
 */
function floorToBucket(date: Date, bucketMs: number): string {
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs).toISOString();
}

export interface ScheduledJobSpec {
  type: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
}

export function scheduledJobsFor(now: Date): ScheduledJobSpec[] {
  const fiveMinutes = floorToBucket(now, 5 * 60_000);
  const fifteenMinutes = floorToBucket(now, 15 * 60_000);
  const day = now.toISOString().slice(0, 10);
  return [
    {
      type: 'waitlist.expire_offers',
      dedupeKey: `schedule:waitlist.expire_offers:${fiveMinutes}`,
      payload: {},
    },
    {
      type: 'booking.reminder',
      dedupeKey: `schedule:booking.reminder:${fifteenMinutes}`,
      payload: { now: now.toISOString() },
    },
    {
      type: 'invoice.due_soon',
      dedupeKey: `schedule:invoice.due_soon:${day}`,
      payload: {},
    },
    {
      type: 'invoice.overdue',
      dedupeKey: `schedule:invoice.overdue:${day}`,
      payload: {},
    },
  ];
}

export interface ScheduledEnqueueResult {
  organizations: number;
  created: number;
}

/** Enqueue the periodic jobs for every organization (idempotent per time bucket). */
export async function enqueueDueScheduledJobs(
  now: Date = new Date(),
  executor: DbExecutor = getDb(),
): Promise<ScheduledEnqueueResult> {
  const orgs = await executor.select({ id: organizations.id }).from(organizations);
  const specs = scheduledJobsFor(now);
  let created = 0;
  for (const org of orgs) {
    for (const spec of specs) {
      const result = await enqueueJob(executor, {
        organizationId: org.id,
        type: spec.type,
        payload: spec.payload,
        dedupeKey: spec.dedupeKey,
        runAt: now,
      });
      if (result.created) created += 1;
    }
  }
  return { organizations: orgs.length, created };
}
