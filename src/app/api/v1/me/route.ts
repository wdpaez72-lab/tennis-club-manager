import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/**
 * Current user + organization context for web and future native clients.
 * Accepts the session cookie or `Authorization: Bearer <session token>`.
 */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);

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
    },
    { headers: { 'cache-control': 'no-store' } },
  );
});
