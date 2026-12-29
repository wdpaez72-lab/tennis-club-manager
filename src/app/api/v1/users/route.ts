import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { listOrganizationUsers } from '@/modules/users/service';

export const dynamic = 'force-dynamic';

/** GET /api/v1/users — users with roles in this organization (requires `users:manage`). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const users = await listOrganizationUsers(ctx);
  return apiSuccess({ users }, { headers: { 'cache-control': 'no-store' } });
});
