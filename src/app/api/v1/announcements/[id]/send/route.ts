import { apiSuccess, withApiHandler } from '@/lib/api';
import { sendAnnouncement } from '@/modules/notifications/announcements';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface AnnouncementRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/announcements/:id/send - fan out a draft announcement to its audience (announcements:send). */
export const POST = withApiHandler<AnnouncementRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const result = await sendAnnouncement(ctx, id);
  return apiSuccess(result);
});
