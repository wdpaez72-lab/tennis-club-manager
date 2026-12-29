import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { cancelCharge } from '@/modules/finance/charges';

export const dynamic = 'force-dynamic';

interface ChargeRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/charges/:id/cancel - cancel an open charge (requires charges:manage). */
export const POST = withApiHandler<ChargeRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const charge = await cancelCharge(ctx, id);
  return apiSuccess({ charge });
});
