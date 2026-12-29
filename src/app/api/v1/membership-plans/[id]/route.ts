import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getPlan, setPlanActive, updatePlan } from '@/modules/memberships/plans';
import { updatePlanSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

interface PlanRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/membership-plans/:id - plan detail. */
export const GET = withApiHandler<PlanRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const plan = await getPlan(ctx, id);
  return apiSuccess({ plan }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/membership-plans/:id - update or archive a plan. */
export const PATCH = withApiHandler<PlanRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updatePlanSchema);
  const plan = await updatePlan(ctx, id, input);
  return apiSuccess({ plan });
});

/** DELETE /api/v1/membership-plans/:id - archive a plan (never deletes history). */
export const DELETE = withApiHandler<PlanRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const plan = await setPlanActive(ctx, id, false);
  return apiSuccess({ plan });
});
