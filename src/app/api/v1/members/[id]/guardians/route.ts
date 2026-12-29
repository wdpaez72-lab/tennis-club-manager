import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { linkGuardian, listGuardians } from '@/modules/members/service';
import { linkGuardianSchema } from '@/modules/members/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface MemberGuardiansContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/members/:id/guardians — guardians linked or pending for a member. */
export const GET = withApiHandler<MemberGuardiansContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const guardians = await listGuardians(ctx, id);
  return apiSuccess({ guardians }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/members/:id/guardians — link an adult guardian to a junior. */
export const POST = withApiHandler<MemberGuardiansContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, linkGuardianSchema);
  const guardian = await linkGuardian(ctx, id, input);
  return apiSuccess({ guardian }, { status: 201 });
});
