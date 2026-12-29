import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { createExpense, listExpenses } from '@/modules/expenses/service';
import { createExpenseSchema } from '@/modules/expenses/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/expenses - list expenses with filters (requires expenses:view). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listExpenses(
    ctx,
    pickSearchParams(request, ['from', 'to', 'category', 'paymentMethod', 'q']),
    pagination,
  );
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/expenses - record an expense (requires expenses:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createExpenseSchema);
  const expense = await createExpense(ctx, input);
  return apiSuccess({ expense }, { status: 201 });
});
