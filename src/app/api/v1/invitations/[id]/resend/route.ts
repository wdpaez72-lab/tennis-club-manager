import { apiSuccess, withApiHandler } from '@/lib/api';
import { resendInvitation } from '@/modules/invitations/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface InvitationContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/v1/invitations/:id/resend — issue a fresh token and expiry for a
 * pending invitation; the previous link stops working. Returns the new link.
 */
export const POST = withApiHandler<InvitationContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const created = await resendInvitation(ctx, id);
  return apiSuccess({ invitation: created.invitation, inviteUrl: created.inviteUrl });
});
