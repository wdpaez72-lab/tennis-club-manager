import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { createStaffBlock, listStaffBlocks } from '@/modules/scheduling/bookings';
import { createStaffBlockSchema } from '@/modules/scheduling/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/staff-blocks - facility/coach blocks in a date range. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const items = await listStaffBlocks(
    ctx,
    pickSearchParams(request, ['from', 'to', 'resourceType']),
  );
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/staff-blocks - block a facility or coach (requires bookings:block). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createStaffBlockSchema);
  const block = await createStaffBlock(ctx, input);
  return apiSuccess({ block }, { status: 201 });
});
