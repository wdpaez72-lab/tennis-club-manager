import { apiSuccess, withApiHandler } from '@/lib/api';
import { revokeInvitation } from '@/modules/invitations/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface InvitationContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/invitations/:id/revoke — revoke a pending invitation. */
export const POST = withApiHandler<InvitationContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const invitation = await revokeInvitation(ctx, id);
  return apiSuccess({ invitation });
});
