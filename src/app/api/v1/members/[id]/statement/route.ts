import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getMemberStatement } from '@/modules/finance/statements';

export const dynamic = 'force-dynamic';

interface MemberRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/members/:id/statement - account statement (staff with billing view or own scope). */
export const GET = withApiHandler<MemberRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const statement = await getMemberStatement(ctx, id);
  return apiSuccess({ statement }, { headers: { 'cache-control': 'no-store' } });
});
