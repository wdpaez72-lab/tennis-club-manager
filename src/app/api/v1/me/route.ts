import { apiSuccess, withApiHandler } from '@/lib/api';
import { listAccessibleMembers } from '@/modules/members/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/**
 * Current user + organization context + own-scope member profiles (the user's
 * own profile and juniors linked as guardian). Accepts the session cookie or
 * `Authorization: Bearer <session token>`.
 */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const accessibleMembers = await listAccessibleMembers(ctx);

  return apiSuccess(
    {
      user: ctx.user,
      roles: ctx.roles,
      permissions: ctx.permissions,
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        slug: ctx.organization.slug,
        settings: {
          locale: ctx.settings.locale,
          currency: ctx.settings.currency,
          timezone: ctx.settings.timezone,
          enabledSports: ctx.settings.enabledSports,
        },
      },
      accessibleMembers,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
});
