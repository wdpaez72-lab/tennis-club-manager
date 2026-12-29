import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { createSubscription, listSubscriptions } from '@/modules/memberships/subscriptions';
import { createSubscriptionSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

/** GET /api/v1/subscriptions - list subscriptions inside the caller's scope. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['memberId', 'status']);
  const result = await listSubscriptions(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/subscriptions - assign a membership plan (requires subscriptions:assign). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createSubscriptionSchema);
  const subscription = await createSubscription(ctx, input);
  return apiSuccess({ subscription }, { status: 201 });
});
