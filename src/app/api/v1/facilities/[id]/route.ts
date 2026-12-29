import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { getFacility, setFacilityActive, updateFacility } from '@/modules/scheduling/facilities';
import { updateFacilitySchema } from '@/modules/scheduling/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface FacilityRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/facilities/:id - facility detail. */
export const GET = withApiHandler<FacilityRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const facility = await getFacility(ctx, id);
  return apiSuccess({ facility }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/facilities/:id - update a facility (requires bookings:manage). */
export const PATCH = withApiHandler<FacilityRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateFacilitySchema);
  const facility = await updateFacility(ctx, id, input);
  return apiSuccess({ facility });
});

/** DELETE /api/v1/facilities/:id - archive a facility. */
export const DELETE = withApiHandler<FacilityRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const facility = await setFacilityActive(ctx, id, false);
  return apiSuccess({ facility });
});
