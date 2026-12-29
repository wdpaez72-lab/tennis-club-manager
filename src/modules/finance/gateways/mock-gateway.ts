import { ServiceUnavailableError } from '@/lib/errors';
import {
  checksumEquals,
  computeWompiEventChecksum,
  parseWompiTransaction,
  sha256Hex,
  type CheckoutRequest,
  type CheckoutSession,
  type GatewayTransaction,
  type PaymentGateway,
  type WebhookVerification,
  type WompiWebhookBody,
} from './types';

export const MOCK_INTEGRITY_SECRET = 'mock_integrity_secret';
export const MOCK_EVENTS_SECRET = 'mock_events_secret';

/**
 * Local simulated gateway for development and E2E tests. Checkout points to an
 * internal route that emits a signed `transaction.updated` webhook and then
 * redirects to the return page, exercising the exact same verification and
 * processing code as Wompi without external network calls.
 */
export class MockGateway implements PaymentGateway {
  readonly provider = 'mock' as const;
  readonly configured = true;

  constructor(private readonly appUrl: string) {}

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    const url = new URL('/api/wompi/mock-checkout', this.appUrl || 'http://localhost:3000');
    url.searchParams.set('reference', request.reference);
    url.searchParams.set('redirect', request.redirectUrl);
    return { checkoutUrl: url.toString(), wompiTransactionId: null };
  }

  verifyWebhook(rawBody: string): WebhookVerification {
    let payload: WompiWebhookBody;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
      payload = parsed as WompiWebhookBody;
    } catch {
      return {
        valid: false,
        eventId: `invalid:${sha256Hex(rawBody)}`,
        eventType: 'unknown',
        transaction: null,
        payload: null,
        reason: 'malformed_json',
      };
    }
    const eventType = typeof payload.event === 'string' ? payload.event : 'unknown';
    const computed = computeWompiEventChecksum(payload, MOCK_EVENTS_SECRET);
    const declared =
      typeof payload.signature?.checksum === 'string' ? payload.signature.checksum : '';
    const valid = Boolean(
      computed.isValidStructure &&
      computed.checksum &&
      declared &&
      checksumEquals(computed.checksum, declared),
    );
    if (!valid) {
      return {
        valid: false,
        eventId: `invalid:${sha256Hex(rawBody)}`,
        eventType,
        transaction: null,
        payload,
        reason: 'invalid_checksum',
      };
    }
    return {
      valid: true,
      eventId: computed.checksum!.toLowerCase(),
      eventType,
      transaction:
        eventType === 'transaction.updated'
          ? parseWompiTransaction(payload.data?.transaction)
          : null,
      payload,
    };
  }

  async fetchTransaction(id: string): Promise<GatewayTransaction> {
    if (!id.startsWith('mock-')) {
      throw new ServiceUnavailableError('Transacción de simulación no encontrada.');
    }
    const statusRaw = id.startsWith('mock-declined')
      ? 'DECLINED'
      : id.startsWith('mock-voided')
        ? 'VOIDED'
        : id.startsWith('mock-error')
          ? 'ERROR'
          : id.startsWith('mock-pending')
            ? 'PENDING'
            : 'APPROVED';
    return {
      id,
      reference: '',
      statusRaw,
      status: 'pending',
      amountCents: 0,
      currency: 'COP',
      statusMessage: 'Simulación',
      payload: {},
    };
  }
}

/** Products labeled only for display; disabled gateway throws on any operation. */
export class DisabledGateway implements PaymentGateway {
  readonly provider = 'disabled' as const;
  readonly configured = false;

  async createCheckout(): Promise<CheckoutSession> {
    throw new ServiceUnavailableError('El pago en línea no está disponible en este momento.');
  }

  verifyWebhook(rawBody: string): WebhookVerification {
    return {
      valid: false,
      eventId: `invalid:${sha256Hex(rawBody)}`,
      eventType: 'unknown',
      transaction: null,
      payload: null,
      reason: 'gateway_disabled',
    };
  }

  async fetchTransaction(): Promise<GatewayTransaction> {
    throw new ServiceUnavailableError('El pago en línea no está disponible en este momento.');
  }
}
