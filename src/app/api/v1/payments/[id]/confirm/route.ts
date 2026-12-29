import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { confirmPayment } from '@/modules/finance/payments';

export const dynamic = 'force-dynamic';

interface PaymentRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/payments/:id/confirm - confirm a pending transfer (requires payments:reconcile). */
export const POST = withApiHandler<PaymentRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const payment = await confirmPayment(ctx, id);
  return apiSuccess({ payment });
});
