import { apiSuccess, withApiHandler } from '@/lib/api';
import { getFinancialSummary } from '@/modules/reports/service';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/summary?from=&to= - billed vs collected, expenses and receivables summary. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const summary = await getFinancialSummary(ctx, pickSearchParams(request, ['from', 'to']));
  return apiSuccess({ summary }, { headers: { 'cache-control': 'no-store' } });
});
