import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { syncSubscriptionStatuses } from '@/modules/finance/billing';
import { billingRunSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

/** POST /api/v1/billing/subscription-status - sync subscription statuses from overdue invoices. */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input =
    request.headers.get('content-length') === '0'
      ? {}
      : await parseJsonBody(request, billingRunSchema);
  const result = await syncSubscriptionStatuses(ctx, input);
  return apiSuccess({ result });
});
