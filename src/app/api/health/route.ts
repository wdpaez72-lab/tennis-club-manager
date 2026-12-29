import { sql } from 'drizzle-orm';
import { apiSuccess, withApiHandler } from '@/lib/api';
import { getDb } from '@/lib/db';
import { ServiceUnavailableError } from '@/lib/errors';
import { reportError } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/**
 * Liveness/readiness probe: reports API + PostgreSQL connectivity and the
 * database round-trip time. Public and intentionally free of secrets or
 * configuration details (authenticated admins get the full status at
 * `/api/v1/system/status` and `/settings/system`).
 */
export const GET = withApiHandler(async () => {
  const startedAt = performance.now();
  try {
    await getDb().execute(sql`select 1`);
  } catch (error) {
    reportError(error, { msg: 'health.database_unavailable' });
    throw new ServiceUnavailableError('La base de datos no está disponible.', {
      database: 'down',
    });
  }

  return apiSuccess(
    {
      status: 'ok',
      database: 'up',
      databaseLatencyMs: Math.round((performance.now() - startedAt) * 10) / 10,
      version: process.env.npm_package_version ?? '0.1.0',
      timestamp: new Date().toISOString(),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
});
