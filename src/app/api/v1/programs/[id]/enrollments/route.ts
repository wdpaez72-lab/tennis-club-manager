import { apiSuccess, parseWithSchema, readJsonObject, withApiHandler } from '@/lib/api';
import { enrollMember, listProgramEnrollments } from '@/modules/scheduling/enrollments';
import { enrollSchema } from '@/modules/scheduling/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface ProgramRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/programs/:id/enrollments - active roster of a program. */
export const GET = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const items = await listProgramEnrollments(ctx, id);
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/programs/:id/enrollments - enroll a member (enrollments:manage or own scope). */
export const POST = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await readJsonObject(request);
  const input = parseWithSchema(enrollSchema, { ...body, programId: id });
  const enrollment = await enrollMember(ctx, input);
  return apiSuccess({ enrollment }, { status: 201 });
});
