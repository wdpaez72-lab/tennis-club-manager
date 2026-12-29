import { apiSuccess, readJsonObject, withApiHandler } from '@/lib/api';
import { cancelBooking } from '@/modules/scheduling/bookings';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface BookingRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/bookings/:id/cancel - cancel a booking (releases occupancy; flags late cancellations). */
export const POST = withApiHandler<BookingRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await readJsonObject(request).catch((): Record<string, unknown> => ({}));
  const booking = await cancelBooking(ctx, id, {
    reason: typeof body.reason === 'string' ? body.reason : null,
    overrideReason: typeof body.overrideReason === 'string' ? body.overrideReason : null,
  });
  return apiSuccess({ booking });
});
