import { apiSuccess, withApiHandler } from '@/lib/api';
import { unlinkGuardian } from '@/modules/members/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface MemberGuardianContext {
  params: Promise<{ id: string; guardianId: string }>;
}

/** DELETE /api/v1/members/:id/guardians/:guardianId — unlink a guardian from a junior. */
export const DELETE = withApiHandler<MemberGuardianContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id, guardianId } = await context.params;
  await unlinkGuardian(ctx, id, guardianId);
  return apiSuccess({ unlinked: true, guardianId });
});
