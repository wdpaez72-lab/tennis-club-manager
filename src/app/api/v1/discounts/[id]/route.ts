import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getDiscount, setDiscountActive, updateDiscount } from '@/modules/memberships/discounts';
import { updateDiscountSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

interface DiscountRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/discounts/:id - discount detail. */
export const GET = withApiHandler<DiscountRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const discount = await getDiscount(ctx, id);
  return apiSuccess({ discount }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/discounts/:id - update a discount. */
export const PATCH = withApiHandler<DiscountRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateDiscountSchema);
  const discount = await updateDiscount(ctx, id, input);
  return apiSuccess({ discount });
});

/** DELETE /api/v1/discounts/:id - archive a discount. */
export const DELETE = withApiHandler<DiscountRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const discount = await setDiscountActive(ctx, id, false);
  return apiSuccess({ discount });
});
