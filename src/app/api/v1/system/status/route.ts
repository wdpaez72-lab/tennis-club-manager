import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getSystemStatus } from '@/modules/system/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/system/status - admin observability snapshot: job queue counts +
 * recent failed jobs, delivery outcomes, webhook verification counters, channel
 * providers and infrastructure flags (requires settings:manage).
 */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const status = await getSystemStatus(ctx);
  return apiSuccess({ status }, { headers: { 'cache-control': 'no-store' } });
});
