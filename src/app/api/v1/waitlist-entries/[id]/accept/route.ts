import { apiSuccess, withApiHandler } from '@/lib/api';
import { acceptWaitlistOffer } from '@/modules/scheduling/enrollments';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface WaitlistRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/waitlist-entries/:id/accept - accept a waitlist offer and become enrolled. */
export const POST = withApiHandler<WaitlistRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const enrollment = await acceptWaitlistOffer(ctx, id);
  return apiSuccess({ enrollment });
});
