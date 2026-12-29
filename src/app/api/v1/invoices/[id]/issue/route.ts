import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { issueInvoice } from '@/modules/finance/invoices';

export const dynamic = 'force-dynamic';

interface InvoiceRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/invoices/:id/issue - issue a draft invoice (requires invoices:manage). */
export const POST = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const invoice = await issueInvoice(ctx, id);
  return apiSuccess({ invoice });
});
