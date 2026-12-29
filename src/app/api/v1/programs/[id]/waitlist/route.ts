import { apiSuccess, parseWithSchema, readJsonObject, withApiHandler } from '@/lib/api';
import { joinWaitlist, listProgramWaitlist } from '@/modules/scheduling/enrollments';
import { joinWaitlistSchema } from '@/modules/scheduling/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface ProgramRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/programs/:id/waitlist - ordered waitlist entries of a program. */
export const GET = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const items = await listProgramWaitlist(ctx, id);
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/programs/:id/waitlist - join the waitlist of a full program. */
export const POST = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await readJsonObject(request).catch((): Record<string, unknown> => ({}));
  const input = parseWithSchema(joinWaitlistSchema, { ...body, programId: id });
  const entry = await joinWaitlist(ctx, input);
  return apiSuccess({ entry }, { status: 201 });
});
