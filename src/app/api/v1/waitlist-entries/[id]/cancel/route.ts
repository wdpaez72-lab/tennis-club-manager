import { apiSuccess, withApiHandler } from '@/lib/api';
import { leaveWaitlist } from '@/modules/scheduling/enrollments';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface WaitlistRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/waitlist-entries/:id/cancel - leave the waitlist or decline an offer. */
export const POST = withApiHandler<WaitlistRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const entry = await leaveWaitlist(ctx, id);
  return apiSuccess({ entry });
});
