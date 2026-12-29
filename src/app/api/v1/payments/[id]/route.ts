import { apiSuccess, withApiHandler } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { getPayment } from '@/modules/finance/payments';

export const dynamic = 'force-dynamic';

interface PaymentRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/payments/:id - payment detail with allocations. */
export const GET = withApiHandler<PaymentRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const payment = await getPayment(ctx, id);
  return apiSuccess({ payment }, { headers: { 'cache-control': 'no-store' } });
});
