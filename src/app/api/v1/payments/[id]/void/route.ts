import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { voidPayment } from '@/modules/finance/payments';
import { voidPaymentSchema } from '@/modules/finance/validation';

export const dynamic = 'force-dynamic';

interface PaymentRouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/payments/:id/void - void a payment (requires payments:reconcile). */
export const POST = withApiHandler<PaymentRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, voidPaymentSchema);
  const payment = await voidPayment(ctx, id, input);
  return apiSuccess({ payment });
});
