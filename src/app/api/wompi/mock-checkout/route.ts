import { eq } from 'drizzle-orm';
import { wompiTransactions } from '@/db/schema';
import { getDb } from '@/lib/db';
import { checkRateLimit, getClientIpFromHeaders } from '@/modules/auth/rate-limit';
import {
  computeWompiEventChecksum,
  getPaymentGateway,
  MOCK_EVENTS_SECRET,
  type WompiWebhookBody,
} from '@/modules/finance/gateways';
import { processWompiWebhook } from '@/modules/finance/wompi';

export const dynamic = 'force-dynamic';

/**
 * Local simulated Wompi Web Checkout (only when PAYMENT_GATEWAY=mock).
 * Emits a correctly signed `transaction.updated` webhook through the same
 * verification/processing pipeline as production and redirects to the return
 * page with the simulated transaction id.
 */
export async function GET(request: Request): Promise<Response> {
  const gateway = getPaymentGateway();
  if (gateway.provider !== 'mock') {
    return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  }
  const rateLimit = checkRateLimit(
    `wompi-mock-checkout:${getClientIpFromHeaders(request.headers)}`,
    {
      limit: 120,
      windowMs: 60_000,
    },
  );
  if (!rateLimit.allowed) {
    return Response.json(
      { error: 'RATE_LIMITED' },
      {
        status: 429,
        headers: { 'retry-after': String(Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000))) },
      },
    );
  }
  const url = new URL(request.url);
  const reference = url.searchParams.get('reference')?.trim() ?? '';
  const outcome = url.searchParams.get('outcome');
  if (!reference || reference.length > 120) {
    return Response.json({ error: 'INVALID_REFERENCE' }, { status: 400 });
  }
  const [row] = await getDb()
    .select()
    .from(wompiTransactions)
    .where(eq(wompiTransactions.reference, reference))
    .limit(1);
  if (!row) {
    return Response.json({ error: 'TRANSACTION_NOT_FOUND' }, { status: 404 });
  }

  let transactionId = row.wompiTransactionId ?? `mock-${row.id.slice(0, 8)}-${Date.now()}`;
  if (row.status === 'created' || row.status === 'pending') {
    const statusRaw = outcome === 'declined' ? 'DECLINED' : 'APPROVED';
    const timestamp = Math.floor(Date.now() / 1000);
    const payload: WompiWebhookBody = {
      event: 'transaction.updated',
      data: {
        transaction: {
          id: transactionId,
          amount_in_cents: row.amountCents,
          reference: row.reference,
          currency: row.currency,
          status: statusRaw,
          status_message:
            statusRaw === 'APPROVED'
              ? 'Transacción aprobada (simulación)'
              : 'Pago rechazado (simulación)',
          payment_method_type: 'CARD',
        },
      },
      environment: 'test',
      signature: {
        properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
        checksum: '',
      },
      timestamp,
      sent_at: new Date().toISOString(),
    };
    const computed = computeWompiEventChecksum(payload, MOCK_EVENTS_SECRET);
    if (!computed.checksum) {
      return Response.json({ error: 'SIGNATURE_ERROR' }, { status: 500 });
    }
    payload.signature = {
      ...payload.signature,
      checksum: computed.checksum,
    };
    const result = await processWompiWebhook(JSON.stringify(payload), { gateway });
    if (result.status !== 200) {
      return Response.json({ error: 'PROCESSING_ERROR', result: result.body }, { status: 502 });
    }
    transactionId = transactionId;
  }

  const target = new URL('/payments/result', url.origin);
  target.searchParams.set('reference', row.reference);
  target.searchParams.set('id', transactionId);
  return Response.redirect(target, 303);
}
