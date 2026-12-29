import { apiSuccess, withApiHandler } from '@/lib/api';
import { getBooking } from '@/modules/scheduling/bookings';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface BookingRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/bookings/:id - booking detail. */
export const GET = withApiHandler<BookingRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const booking = await getBooking(ctx, id);
  return apiSuccess({ booking }, { headers: { 'cache-control': 'no-store' } });
});
