import { sql } from 'drizzle-orm';
import { apiSuccess, withApiHandler } from '@/lib/api';
import { getDb } from '@/lib/db';
import { ServiceUnavailableError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

/** Liveness/readiness probe: reports API and PostgreSQL connectivity. */
export const GET = withApiHandler(async () => {
  try {
    await getDb().execute(sql`select 1`);
  } catch (error) {
    console.error('[health] Database check failed', error);
    throw new ServiceUnavailableError('La base de datos no está disponible.', {
      database: 'down',
    });
  }

  return apiSuccess(
    {
      status: 'ok',
      database: 'up',
      version: process.env.npm_package_version ?? '0.1.0',
      timestamp: new Date().toISOString(),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
});
