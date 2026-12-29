import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getInvoice } from '@/modules/finance/invoices';

export const dynamic = 'force-dynamic';

interface InvoiceRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/invoices/:id - invoice with lines and payments. */
export const GET = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const invoice = await getInvoice(ctx, id);
  return apiSuccess({ invoice }, { headers: { 'cache-control': 'no-store' } });
});
