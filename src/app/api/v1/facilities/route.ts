import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { createFacility, listFacilities } from '@/modules/scheduling/facilities';
import { createFacilitySchema } from '@/modules/scheduling/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/facilities - list facilities (members see active ones only). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const items = await listFacilities(ctx, pickSearchParams(request, ['q', 'status']));
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/facilities - create a facility (requires bookings:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createFacilitySchema);
  const facility = await createFacility(ctx, input);
  return apiSuccess({ facility }, { status: 201 });
});
