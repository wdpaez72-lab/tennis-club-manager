import { processWompiWebhook } from '@/modules/finance/wompi';

export const dynamic = 'force-dynamic';

/**
 * POST /api/wompi/webhook — Wompi transaction events (outside /api/v1).
 * Reads the raw body, verifies the event checksum, records the delivery
 * idempotently and applies approved payments to invoices.
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const result = await processWompiWebhook(rawBody, { headers: request.headers });
  return Response.json(result.body, { status: result.status });
}
