import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { attachDiscount } from '@/modules/memberships/subscriptions';
import { attachDiscountSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

interface SubscriptionRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/subscriptions/:id/discounts - apply a discount (requires discounts:manage). */
export const POST = withApiHandler<SubscriptionRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, attachDiscountSchema);
  const subscription = await attachDiscount(ctx, id, input);
  return apiSuccess({ subscription }, { status: 201 });
});
