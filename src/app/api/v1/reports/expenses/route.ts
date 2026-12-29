import { apiSuccess, withApiHandler } from '@/lib/api';
import { getExpensesReport } from '@/modules/reports/service';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/expenses?from=&to=&groupBy=day|week|month - expenses by category/method/period. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const report = await getExpensesReport(ctx, pickSearchParams(request, ['from', 'to', 'groupBy']));
  return apiSuccess({ report }, { headers: { 'cache-control': 'no-store' } });
});
