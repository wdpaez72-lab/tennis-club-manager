import { createHash, timingSafeEqual } from 'node:crypto';

/** Normalized transaction statuses shared by all gateway adapters. */
export type GatewayStatus = 'pending' | 'approved' | 'declined' | 'voided' | 'error';

export interface CheckoutRequest {
  reference: string;
  amountCents: number;
  currency: string;
  redirectUrl: string;
  customerEmail?: string | null;
  description?: string | null;
}

export interface CheckoutSession {
  checkoutUrl: string;
  /** Some gateways return the transaction id immediately; Wompi Web Checkout does not. */
  wompiTransactionId?: string | null;
}

export interface GatewayTransaction {
  id: string;
  reference: string;
  statusRaw: string;
  status: GatewayStatus;
  amountCents: number;
  currency: string;
  statusMessage?: string | null;
  payload: Record<string, unknown>;
}

export interface WebhookVerification {
  valid: boolean;
  eventId: string;
  eventType: string;
  transaction: GatewayTransaction | null;
  payload: unknown;
  reason?: string;
}

/**
 * Payment gateway abstraction (DESIGN §4.4). Wompi is the first adapter; the
 * mock adapter powers local/E2E flows and a disabled adapter keeps the app
 * working with manual payments when gateway credentials are missing.
 */
export interface PaymentGateway {
  readonly provider: 'wompi' | 'mock' | 'disabled';
  readonly configured: boolean;
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  verifyWebhook(rawBody: string, headers?: Headers): WebhookVerification;
  fetchTransaction(id: string): Promise<GatewayTransaction>;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Constant-time comparison of two hex digests (case-insensitive). */
export function checksumEquals(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  const received = Buffer.from(receivedHex.trim().toLowerCase(), 'utf8');
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

/** Map Wompi transaction statuses (APPROVED, DECLINED, VOIDED, ERROR, PENDING…) to normalized ones. */
export function mapWompiStatus(rawStatus: string): GatewayStatus {
  switch (rawStatus.trim().toUpperCase()) {
    case 'APPROVED':
      return 'approved';
    case 'DECLINED':
      return 'declined';
    case 'VOIDED':
      return 'voided';
    case 'ERROR':
      return 'error';
    case 'PENDING':
    case 'CREATED':
    default:
      return 'pending';
  }
}

export interface WompiWebhookBody {
  event?: unknown;
  data?: Record<string, unknown>;
  environment?: unknown;
  signature?: { properties?: unknown; checksum?: unknown };
  timestamp?: unknown;
  sent_at?: unknown;
}

export function parseWompiTransaction(raw: unknown): GatewayTransaction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const tx = raw as Record<string, unknown>;
  if (typeof tx.id !== 'string' || typeof tx.reference !== 'string') return null;
  const amount = Number(tx.amount_in_cents);
  const statusRaw = typeof tx.status === 'string' ? tx.status : 'PENDING';
  return {
    id: tx.id,
    reference: tx.reference,
    statusRaw,
    status: mapWompiStatus(statusRaw),
    amountCents: Number.isFinite(amount) ? Math.trunc(amount) : 0,
    currency: typeof tx.currency === 'string' ? tx.currency.toUpperCase() : 'COP',
    statusMessage: typeof tx.status_message === 'string' ? tx.status_message : null,
    payload: tx,
  };
}

/** Resolve a dotted path (`transaction.id`) inside an object. */
export function readPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, source);
}

/**
 * Wompi event checksum (docs.wompi.co/docs/colombia/eventos):
 * SHA-256 of the values referenced by `signature.properties` (in order),
 * followed by `timestamp` and the events secret.
 */
export function computeWompiEventChecksum(
  payload: WompiWebhookBody,
  eventsSecret: string,
): { checksum: string | null; isValidStructure: boolean } {
  const checksum = payload.signature?.checksum;
  const properties = payload.signature?.properties;
  const timestamp = payload.timestamp;
  if (typeof checksum !== 'string' || !Array.isArray(properties)) {
    return { checksum: null, isValidStructure: false };
  }
  if (typeof timestamp !== 'number' && typeof timestamp !== 'string') {
    return { checksum: null, isValidStructure: false };
  }
  const data = payload.data ?? {};
  let concatenated = '';
  for (const property of properties) {
    if (typeof property !== 'string') return { checksum: null, isValidStructure: false };
    const value = readPath(data, property);
    if (value === null || value === undefined || typeof value === 'object') {
      return { checksum: null, isValidStructure: false };
    }
    concatenated += String(value);
  }
  concatenated += String(timestamp) + eventsSecret;
  return { checksum: sha256Hex(concatenated), isValidStructure: true };
}
