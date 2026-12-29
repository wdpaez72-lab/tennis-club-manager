import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { createPlan, listPlans } from '@/modules/memberships/plans';
import { createPlanSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

/** GET /api/v1/membership-plans - list membership plans. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['q', 'status']);
  const result = await listPlans(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/membership-plans - create a plan (requires plans:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createPlanSchema);
  const plan = await createPlan(ctx, input);
  return apiSuccess({ plan }, { status: 201 });
});
