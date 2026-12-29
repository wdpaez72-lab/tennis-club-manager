import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getSubscription, updateSubscription } from '@/modules/memberships/subscriptions';
import { updateSubscriptionSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

interface SubscriptionRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/subscriptions/:id - subscription detail. */
export const GET = withApiHandler<SubscriptionRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const subscription = await getSubscription(ctx, id);
  return apiSuccess({ subscription }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/subscriptions/:id - update a subscription (requires subscriptions:manage). */
export const PATCH = withApiHandler<SubscriptionRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateSubscriptionSchema);
  const subscription = await updateSubscription(ctx, id, input);
  return apiSuccess({ subscription });
});
