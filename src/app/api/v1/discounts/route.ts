import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { createDiscount, listDiscounts } from '@/modules/memberships/discounts';
import { createDiscountSchema } from '@/modules/memberships/validation';

export const dynamic = 'force-dynamic';

/** GET /api/v1/discounts - list discounts (requires discounts:manage). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['q', 'status', 'scope', 'category']);
  const result = await listDiscounts(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/discounts - create a discount (requires discounts:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createDiscountSchema);
  const discount = await createDiscount(ctx, input);
  return apiSuccess({ discount }, { status: 201 });
});
