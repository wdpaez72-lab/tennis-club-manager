import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { createAnnouncement, listAnnouncements } from '@/modules/notifications/announcements';
import { createAnnouncementSchema } from '@/modules/notifications/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/announcements - staff announcement history (announcements:send). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listAnnouncements(ctx, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/announcements - create a draft announcement (announcements:send). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createAnnouncementSchema);
  const announcement = await createAnnouncement(ctx, input);
  return apiSuccess({ announcement }, { status: 201 });
});
