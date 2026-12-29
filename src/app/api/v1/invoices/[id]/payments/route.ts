import {
  apiSuccess,
  buildPaginationMeta,
  parsePagination,
  parseWithSchema,
  withApiHandler,
} from '@/lib/api';
import { ValidationError } from '@/lib/errors';
import { listPayments, recordPayment } from '@/modules/finance/payments';
import { recordPaymentSchema } from '@/modules/finance/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface InvoiceRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/invoices/:id/payments - payments linked to an invoice. */
export const GET = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listPayments(ctx, { invoiceId: id }, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/invoices/:id/payments - record a cash/bank transfer payment (requires payments:record). */
export const POST = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError('El cuerpo de la solicitud debe ser JSON válido.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser JSON válido.');
  }
  // The invoice comes from the path; it satisfies the "member or invoice" rule.
  const input = parseWithSchema(recordPaymentSchema, { ...raw, invoiceId: id });
  const payment = await recordPayment(ctx, input);
  return apiSuccess({ payment }, { status: 201 });
});
