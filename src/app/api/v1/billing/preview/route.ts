import { apiSuccess, withApiHandler } from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getBillingPreview } from '@/modules/finance/billing';

export const dynamic = 'force-dynamic';

/** GET /api/v1/billing/preview - dry-run billing summary (requires invoices:manage). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const query = pickSearchParams(request, ['asOfDate']);
  const preview = await getBillingPreview(ctx, { asOfDate: query.asOfDate });
  return apiSuccess({ preview }, { headers: { 'cache-control': 'no-store' } });
});
