import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { voidInvoice } from '@/modules/finance/invoices';
import { voidInvoiceSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

interface InvoiceRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/invoices/:id/void - void an unpaid invoice (requires invoices:manage). */
export const POST = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, voidInvoiceSchema);
  const invoice = await voidInvoice(ctx, id, input);
  return apiSuccess({ invoice });
});
