import { apiSuccess, withApiHandler } from '@/lib/api';
import { getDashboardData } from '@/modules/dashboard/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/dashboard - role-aware dashboard summary for the current user. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const dashboard = await getDashboardData(ctx);
  return apiSuccess({ dashboard }, { headers: { 'cache-control': 'no-store' } });
});
