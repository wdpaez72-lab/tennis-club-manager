import { apiSuccess, withApiHandler } from '@/lib/api';
import { getReceivablesReport } from '@/modules/reports/service';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/receivables?asOf= - outstanding invoices with aging buckets. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const report = await getReceivablesReport(ctx, pickSearchParams(request, ['asOf']));
  return apiSuccess({ report }, { headers: { 'cache-control': 'no-store' } });
});
