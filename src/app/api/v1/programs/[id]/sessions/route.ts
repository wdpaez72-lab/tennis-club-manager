import { apiSuccess, withApiHandler } from '@/lib/api';
import { listProgramSessions } from '@/modules/scheduling/programs';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface ProgramRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/programs/:id/sessions - materialized sessions of a program. */
export const GET = withApiHandler<ProgramRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const items = await listProgramSessions(ctx, id);
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});
