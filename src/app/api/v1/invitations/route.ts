import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { createInvitation, listInvitations } from '@/modules/invitations/service';
import { createInvitationSchema } from '@/modules/invitations/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/invitations — list invitations visible to the caller's permissions. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const query = pickSearchParams(request, ['status', 'kind', 'q']);
  const invitations = await listInvitations(ctx, query);
  return apiSuccess({ invitations }, { headers: { 'cache-control': 'no-store' } });
});

/**
 * POST /api/v1/invitations — invite a member, a junior's guardian or staff.
 * The raw token is only ever returned here (inside `inviteUrl`).
 */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createInvitationSchema);
  const created = await createInvitation(ctx, input);
  return apiSuccess(
    { invitation: created.invitation, inviteUrl: created.inviteUrl },
    { status: 201 },
  );
});
