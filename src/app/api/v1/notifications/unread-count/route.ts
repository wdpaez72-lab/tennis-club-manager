import { apiSuccess, withApiHandler } from '@/lib/api';
import { getUnreadNotificationCount } from '@/modules/notifications/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/notifications/unread-count - lightweight unread counter for the bell. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const unreadCount = await getUnreadNotificationCount(ctx.organizationId, ctx.user.id);
  return apiSuccess({ unreadCount }, { headers: { 'cache-control': 'no-store' } });
});
