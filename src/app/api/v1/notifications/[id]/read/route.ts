import { apiSuccess, withApiHandler } from '@/lib/api';
import { markNotificationRead } from '@/modules/notifications/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface NotificationRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/notifications/:id/read - mark one of the caller's notifications as read. */
export const POST = withApiHandler<NotificationRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const notification = await markNotificationRead(ctx, id);
  return apiSuccess({ notification });
});
