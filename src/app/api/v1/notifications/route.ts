import { apiSuccess, buildPaginationMeta, parsePagination, withApiHandler } from '@/lib/api';
import { listNotifications } from '@/modules/notifications/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/notifications - the caller's own inbox (newest first) + unread count. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const unreadParam = url.searchParams.get('unread');
  const result = await listNotifications(
    ctx,
    { unreadOnly: unreadParam === '1' || unreadParam === 'true' },
    pagination,
  );
  return apiSuccess(
    { items: result.items, unreadCount: result.unreadCount },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});
