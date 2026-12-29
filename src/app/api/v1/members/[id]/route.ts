import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { getMember, updateMember } from '@/modules/members/service';
import { updateMemberSchema } from '@/modules/members/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface MemberRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/members/:id — member detail inside the caller's scope. */
export const GET = withApiHandler<MemberRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const member = await getMember(ctx, id);
  return apiSuccess({ member }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/members/:id — update a member profile (staff with `members:manage`). */
export const PATCH = withApiHandler<MemberRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateMemberSchema);
  const member = await updateMember(ctx, id, input);
  return apiSuccess({ member });
});
