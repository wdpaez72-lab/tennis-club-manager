import { z } from 'zod';
import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { acceptInvitation } from '@/modules/invitations/service';
import { acceptInvitationSchema } from '@/modules/invitations/validation';

export const dynamic = 'force-dynamic';

const acceptBodySchema = acceptInvitationSchema.extend({
  token: z.string({ error: 'La invitación no es válida.' }).min(1, 'La invitación no es válida.'),
});

/**
 * POST /api/v1/invitations/accept — public endpoint (no session) used by the
 * invite page and future mobile clients: sets the password, creates the user
 * and links the member profile / guardian rows / staff role.
 */
export const POST = withApiHandler(async (request) => {
  const body = await parseJsonBody(request, acceptBodySchema);
  const result = await acceptInvitation(body.token, { name: body.name, password: body.password });
  return apiSuccess(
    {
      user: { id: result.userId, email: result.email },
      kind: result.kind,
      roleKey: result.roleKey,
      memberId: result.memberId,
    },
    { status: 201 },
  );
});
