import { apiSuccess, withApiHandler } from '@/lib/api';
import { getCalendar } from '@/modules/scheduling/calendar';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/calendar?from=&to=&facilityId=&coachUserId=&memberId=&programId=&kind= - scoped events. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const result = await getCalendar(
    ctx,
    pickSearchParams(request, [
      'from',
      'to',
      'facilityId',
      'coachUserId',
      'memberId',
      'programId',
      'kind',
    ]),
  );
  return apiSuccess(result, { headers: { 'cache-control': 'no-store' } });
});
