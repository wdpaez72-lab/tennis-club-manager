import { apiSuccess, withApiHandler } from '@/lib/api';
import { startCheckout } from '@/modules/finance/wompi';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface InvoiceRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/invoices/:id/checkout - start a Wompi checkout for the full invoice balance. */
export const POST = withApiHandler<InvoiceRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const result = await startCheckout(ctx, id);
  return apiSuccess(
    { transaction: result.transaction, checkoutUrl: result.checkoutUrl },
    { status: 201 },
  );
});
