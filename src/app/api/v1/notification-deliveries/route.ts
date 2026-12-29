import { apiSuccess, buildPaginationMeta, parsePagination, withApiHandler } from '@/lib/api';
import { getChannelsReadiness } from '@/modules/notifications/channels';
import { listNotificationDeliveries } from '@/modules/notifications/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { pickSearchParams } from '@/modules/api/query';

export const dynamic = 'force-dynamic';

/** GET /api/v1/notification-deliveries - admin delivery log + provider readiness (settings:manage). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listNotificationDeliveries(
    ctx,
    pickSearchParams(request, ['channel', 'status']),
    pagination,
  );
  return apiSuccess(
    {
      items: result.items,
      counts: result.counts,
      providers: getChannelsReadiness(),
    },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});
