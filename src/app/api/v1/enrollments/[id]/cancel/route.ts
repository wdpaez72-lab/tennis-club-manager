import { apiSuccess, readJsonObject, withApiHandler } from '@/lib/api';
import { cancelEnrollment } from '@/modules/scheduling/enrollments';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface EnrollmentRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/enrollments/:id/cancel - cancel an enrollment (frees the seat and offers the waitlist). */
export const POST = withApiHandler<EnrollmentRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await readJsonObject(request).catch((): Record<string, unknown> => ({}));
  const enrollment = await cancelEnrollment(ctx, id, {
    reason: typeof body.reason === 'string' ? body.reason : null,
    overrideReason: typeof body.overrideReason === 'string' ? body.overrideReason : null,
  });
  return apiSuccess({ enrollment });
});
