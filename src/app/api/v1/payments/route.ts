import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { listPayments, recordPayment } from '@/modules/finance/payments';
import { recordPaymentSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

/** GET /api/v1/payments - list payments inside the caller's scope. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['status', 'method', 'memberId', 'invoiceId', 'q']);
  const result = await listPayments(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/payments - record a cash or bank transfer payment (requires payments:record). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, recordPaymentSchema);
  const payment = await recordPayment(ctx, input);
  return apiSuccess({ payment }, { status: 201 });
});
