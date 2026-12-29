import { apiSuccess, withApiHandler } from '@/lib/api';
import { getIncomeReport } from '@/modules/reports/service';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/income?from=&to=&groupBy=day|week|month - income by period/type/method. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const report = await getIncomeReport(ctx, pickSearchParams(request, ['from', 'to', 'groupBy']));
  return apiSuccess({ report }, { headers: { 'cache-control': 'no-store' } });
});
