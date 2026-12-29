import { apiSuccess, withApiHandler } from '@/lib/api';
import { markAllNotificationsRead } from '@/modules/notifications/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** POST /api/v1/notifications/read-all - mark every unread notification of the caller as read. */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const result = await markAllNotificationsRead(ctx);
  return apiSuccess({ updated: result.updated });
});
