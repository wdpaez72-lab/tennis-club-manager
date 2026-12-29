import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { createInvoice, listInvoices } from '@/modules/finance/invoices';
import { createInvoiceSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

/** GET /api/v1/invoices - list invoices inside the caller's scope. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['status', 'memberId', 'q']);
  const result = await listInvoices(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/invoices - create an invoice from open charges (requires invoices:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createInvoiceSchema);
  const invoice = await createInvoice(ctx, input);
  return apiSuccess({ invoice }, { status: 201 });
});
