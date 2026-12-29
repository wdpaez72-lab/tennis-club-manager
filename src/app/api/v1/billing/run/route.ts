import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { runBilling } from '@/modules/finance/billing';
import { billingRunSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

/** POST /api/v1/billing/run - run billing now (requires invoices:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input =
    request.headers.get('content-length') === '0'
      ? {}
      : await parseJsonBody(request, billingRunSchema);
  const run = await runBilling(ctx, input);
  return apiSuccess({ run }, { status: 201 });
});
