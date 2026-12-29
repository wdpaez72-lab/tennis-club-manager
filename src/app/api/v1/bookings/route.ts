import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { createBooking, listBookings } from '@/modules/scheduling/bookings';
import { createBookingSchema } from '@/modules/scheduling/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/bookings - bookings inside the caller's scope (staff all, coach own, member own scope). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listBookings(
    ctx,
    pickSearchParams(request, ['memberId', 'facilityId', 'coachUserId', 'status', 'from', 'to']),
    pagination,
  );
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/bookings - book a court or a private lesson. */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createBookingSchema);
  const booking = await createBooking(ctx, input);
  return apiSuccess({ booking }, { status: 201 });
});
