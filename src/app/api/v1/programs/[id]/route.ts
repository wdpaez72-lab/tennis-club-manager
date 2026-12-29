import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { getProgram, setProgramActive, updateProgram } from '@/modules/scheduling/programs';
import { updateProgramSchema } from '@/modules/scheduling/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface ProgramRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/programs/:id - program detail. */
export const GET = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const program = await getProgram(ctx, id);
  return apiSuccess({ program }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/programs/:id - update a program (classes:manage). */
export const PATCH = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateProgramSchema);
  const program = await updateProgram(ctx, id, input);
  return apiSuccess({ program });
});

/** DELETE /api/v1/programs/:id - archive a program. */
export const DELETE = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const program = await setProgramActive(ctx, id, false);
  return apiSuccess({ program });
});
