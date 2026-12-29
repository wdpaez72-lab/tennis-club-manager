import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { jobs, notificationDeliveries, paymentWebhookEvents } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { isPaymentGatewayConfigured } from '@/modules/finance/gateways';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { getChannelsReadiness, type ChannelReadiness } from '@/modules/notifications/channels';

export interface SystemJobError {
  id: string;
  type: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  updatedAt: Date;
}

export interface SystemStatus {
  generatedAt: Date;
  jobs: {
    total: number;
    counts: {
      queued: number;
      running: number;
      completed: number;
      failed: number;
    };
    oldestQueuedAt: Date | null;
    recentFailed: SystemJobError[];
  };
  deliveries: {
    total: number;
    counts: {
      queued: number;
      sent: number;
      skipped: number;
      failed: number;
      dead: number;
    };
  };
  webhooks: {
    last24h: number;
    invalidLast24h: number;
  };
  providers: ChannelReadiness;
  infrastructure: {
    storageDriver: string;
    paymentGatewayConfigured: boolean;
  };
}

/**
 * Admin observability snapshot for the current organization: job queue state
 * (including recent permanently failed jobs), notification delivery outcomes,
 * Wompi webhook verification counters for the last 24h, channel provider
 * readiness and infrastructure flags. Requires `settings:manage` (admin).
 * Payloads are never returned — only ids, types, attempts and error text.
 */
export async function getSystemStatus(
  ctx: BillingActor,
  executor: DbExecutor = getDb(),
): Promise<SystemStatus> {
  requireStaffPermission(ctx, 'settings:manage');
  const organizationId = ctx.organizationId;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [jobCountRows, oldestQueuedRow, recentFailedRows, deliveryCountRows, webhookRow] =
    await Promise.all([
      executor
        .select({ status: jobs.status, value: count() })
        .from(jobs)
        .where(eq(jobs.organizationId, organizationId))
        .groupBy(jobs.status),
      executor
        .select({ oldest: sql<Date | string | null>`min(${jobs.runAt})` })
        .from(jobs)
        .where(and(eq(jobs.organizationId, organizationId), eq(jobs.status, 'queued'))),
      executor
        .select({
          id: jobs.id,
          type: jobs.type,
          attempts: jobs.attempts,
          maxAttempts: jobs.maxAttempts,
          lastError: jobs.lastError,
          updatedAt: jobs.updatedAt,
        })
        .from(jobs)
        .where(and(eq(jobs.organizationId, organizationId), eq(jobs.status, 'failed')))
        .orderBy(desc(jobs.updatedAt), desc(jobs.id))
        .limit(10),
      executor
        .select({ status: notificationDeliveries.status, value: count() })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.organizationId, organizationId))
        .groupBy(notificationDeliveries.status),
      executor
        .select({
          total: count(),
          invalid: sql<string>`coalesce(sum(case when ${paymentWebhookEvents.signatureValid} = false then 1 else 0 end), 0)`,
        })
        // Webhook events are recorded per provider event (global idempotency
        // log, no organization_id column), so these counters are club-wide.
        .from(paymentWebhookEvents)
        .where(gte(paymentWebhookEvents.receivedAt, since)),
    ]);

  const jobCounts = { queued: 0, running: 0, completed: 0, failed: 0 };
  let jobsTotal = 0;
  for (const row of jobCountRows) {
    const value = Number(row.value ?? 0);
    jobsTotal += value;
    if (row.status in jobCounts) jobCounts[row.status as keyof typeof jobCounts] = value;
  }
  const deliveryCounts = { queued: 0, sent: 0, skipped: 0, failed: 0, dead: 0 };
  let deliveriesTotal = 0;
  for (const row of deliveryCountRows) {
    const value = Number(row.value ?? 0);
    deliveriesTotal += value;
    if (row.status in deliveryCounts) {
      deliveryCounts[row.status as keyof typeof deliveryCounts] = value;
    }
  }
  const oldestRaw = oldestQueuedRow[0]?.oldest ?? null;
  const env = getServerEnv();

  return {
    generatedAt: new Date(),
    jobs: {
      total: jobsTotal,
      counts: jobCounts,
      oldestQueuedAt: oldestRaw ? new Date(oldestRaw) : null,
      recentFailed: recentFailedRows.map((row) => ({
        id: row.id,
        type: row.type,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        lastError: row.lastError,
        updatedAt: row.updatedAt,
      })),
    },
    deliveries: { total: deliveriesTotal, counts: deliveryCounts },
    webhooks: {
      last24h: Number(webhookRow[0]?.total ?? 0),
      invalidLast24h: Number(webhookRow[0]?.invalid ?? 0),
    },
    providers: getChannelsReadiness(),
    infrastructure: {
      storageDriver: env.STORAGE_DRIVER,
      paymentGatewayConfigured: isPaymentGatewayConfigured(),
    },
  };
}
