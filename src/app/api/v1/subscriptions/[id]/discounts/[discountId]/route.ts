import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { removeDiscount } from '@/modules/memberships/subscriptions';

export const dynamic = 'force-dynamic';

interface SubscriptionDiscountRouteContext {
  params: Promise<{ id: string; discountId: string }>;
}

/** DELETE /api/v1/subscriptions/:id/discounts/:discountId - remove an applied discount. */
export const DELETE = withApiHandler<SubscriptionDiscountRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id, discountId } = await context.params;
  const subscription = await removeDiscount(ctx, id, discountId);
  return apiSuccess({ subscription });
});
