import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import {
  getNotificationPreferences,
  updateNotificationPreferences,
} from '@/modules/notifications/service';
import { notificationPreferencesPutSchema } from '@/modules/notifications/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/notification-preferences - effective preferences for the caller (notifications:manage_own). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const result = await getNotificationPreferences(ctx);
  return apiSuccess({ preferences: result.preferences });
});

/** PUT /api/v1/notification-preferences - update the caller's preferences/consent. */
export const PUT = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, notificationPreferencesPutSchema);
  const result = await updateNotificationPreferences(ctx, input.preferences);
  return apiSuccess({ preferences: result.preferences });
});
