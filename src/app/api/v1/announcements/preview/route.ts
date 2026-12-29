import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { previewAnnouncementAudience } from '@/modules/notifications/announcements';
import { announcementAudienceInputSchema } from '@/modules/notifications/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** POST /api/v1/announcements/preview - resolve an audience selector to a recipient count (announcements:send). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, announcementAudienceInputSchema);
  const preview = await previewAnnouncementAudience(ctx, input);
  return apiSuccess({ preview });
});
