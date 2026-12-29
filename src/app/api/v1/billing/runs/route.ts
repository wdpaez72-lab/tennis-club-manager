import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { listBillingRuns } from '@/modules/finance/billing';

export const dynamic = 'force-dynamic';

/** GET /api/v1/billing/runs - recent billing runs (requires invoices:manage). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const runs = await listBillingRuns(ctx);
  return apiSuccess({ items: runs }, { headers: { 'cache-control': 'no-store' } });
});
