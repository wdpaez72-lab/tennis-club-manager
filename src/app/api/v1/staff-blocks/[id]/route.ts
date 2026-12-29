import { apiSuccess, withApiHandler } from '@/lib/api';
import { cancelStaffBlock } from '@/modules/scheduling/bookings';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface StaffBlockRouteContext {
  params: Promise<{ id: string }>;
}

/** DELETE /api/v1/staff-blocks/:id - cancel a staff block and release its occupancy. */
export const DELETE = withApiHandler<StaffBlockRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  await cancelStaffBlock(ctx, id);
  return apiSuccess({ cancelled: true });
});
