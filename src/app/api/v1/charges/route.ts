import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { cancelCharge as _unused, createCharge, listCharges } from '@/modules/finance/charges';
import { createChargeSchema } from '@/modules/finance/validation';

void _unused;
export const dynamic = 'force-dynamic';

/** GET /api/v1/charges - list charges (requires charges:view). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['memberId', 'status', 'type']);
  const result = await listCharges(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/charges - create a manual charge (requires charges:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createChargeSchema);
  const charge = await createCharge(ctx, input);
  return apiSuccess({ charge }, { status: 201 });
});
