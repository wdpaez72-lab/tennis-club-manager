import { logEvent } from '@/lib/logger';
import { checkRateLimit, getClientIpFromHeaders } from '@/modules/auth/rate-limit';
import { processWompiWebhook } from '@/modules/finance/wompi';

export const dynamic = 'force-dynamic';

/** Wompi events are tiny JSON documents; reject oversized bodies early. */
const MAX_WEBHOOK_BODY_BYTES = 128 * 1024;
const WEBHOOK_RATE_LIMIT = 300;
const WEBHOOK_RATE_WINDOW_MS = 60_000;

function jsonError(error: string, status: number, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/**
 * POST /api/wompi/webhook - Wompi transaction events (outside /api/v1).
 * Hardening: per-IP rate limit (429), 128 KB body limit (413), raw-body
 * SHA-256 event checksum verification inside `processWompiWebhook`
 * (forged/invalid signatures are recorded and rejected with 401) and
 * idempotent processing.
 */
export async function POST(request: Request): Promise<Response> {
  const ip = getClientIpFromHeaders(request.headers);
  const limit = checkRateLimit(`wompi-webhook:${ip}`, {
    limit: WEBHOOK_RATE_LIMIT,
    windowMs: WEBHOOK_RATE_WINDOW_MS,
  });
  if (!limit.allowed) {
    logEvent('warn', 'wompi.webhook.rate_limited', { ip });
    return jsonError('rate_limited', 429, {
      'retry-after': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))),
    });
  }
  const declaredLength = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
    logEvent('warn', 'wompi.webhook.payload_too_large', { ip, declaredLength });
    return jsonError('payload_too_large', 413);
  }
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_WEBHOOK_BODY_BYTES) {
    logEvent('warn', 'wompi.webhook.payload_too_large', { ip });
    return jsonError('payload_too_large', 413);
  }
  const result = await processWompiWebhook(rawBody, { headers: request.headers });
  if (result.status >= 400) {
    const body = result.body as { result?: string };
    logEvent('warn', 'wompi.webhook.rejected', {
      ip,
      status: result.status,
      result: body.result ?? null,
    });
  }
  return Response.json(result.body, {
    status: result.status,
    headers: { 'cache-control': 'no-store' },
  });
}
