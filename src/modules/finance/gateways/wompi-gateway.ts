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

export interface WompiGatewayConfig {
  publicKey: string;
  integritySecret: string;
  eventsSecret: string;
  apiBase: string;
  checkoutUrl: string;
}

/**
 * Wompi Web Checkout adapter (Colombia).
 * - Checkout: GET `checkoutUrl` with public-key, currency, amount-in-cents,
 *   reference, redirect-url and `signature:integrity` = SHA-256 of
 *   `reference + amountInCents + currency + integritySecret`.
 * - Webhook: `transaction.updated` events verified with the SHA-256 checksum
 *   described in Wompi's events documentation.
 * - Transactions API: `GET {apiBase}/transactions/{id}` with the public key.
 */
export class WompiGateway implements PaymentGateway {
  readonly provider = 'wompi' as const;
  readonly configured = true;

  constructor(private readonly config: WompiGatewayConfig) {}

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    const integrity = sha256Hex(
      `${request.reference}${request.amountCents}${request.currency}${this.config.integritySecret}`,
    );
    const params = new URLSearchParams({
      'public-key': this.config.publicKey,
      currency: request.currency,
      'amount-in-cents': String(request.amountCents),
      reference: request.reference,
      'signature:integrity': integrity,
      'redirect-url': request.redirectUrl,
    });
    if (request.customerEmail) params.set('customer-data:email', request.customerEmail);
    return {
      checkoutUrl: `${this.config.checkoutUrl}?${params.toString()}`,
      wompiTransactionId: null,
    };
  }

  verifyWebhook(rawBody: string, headers?: Headers): WebhookVerification {
    let payload: WompiWebhookBody;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          valid: false,
          eventId: `invalid:${sha256Hex(rawBody)}`,
          eventType: 'unknown',
          transaction: null,
          payload: parsed,
          reason: 'malformed_payload',
        };
      }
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
    const declaredChecksum =
      typeof payload.signature?.checksum === 'string'
        ? payload.signature.checksum
        : (headers?.get('x-event-checksum') ?? '');
    const computed = computeWompiEventChecksum(payload, this.config.eventsSecret);
    const valid = Boolean(
      computed.isValidStructure &&
      computed.checksum &&
      declaredChecksum &&
      checksumEquals(computed.checksum, declaredChecksum),
    );
    if (!valid) {
      return {
        valid: false,
        eventId: `invalid:${sha256Hex(rawBody)}`,
        eventType,
        transaction: null,
        payload,
        reason: computed.isValidStructure ? 'invalid_checksum' : 'invalid_signature_shape',
      };
    }
    const transaction =
      eventType === 'transaction.updated' ? parseWompiTransaction(payload.data?.transaction) : null;
    return {
      valid: true,
      eventId: computed.checksum!.toLowerCase(),
      eventType,
      transaction,
      payload,
    };
  }

  async fetchTransaction(id: string): Promise<GatewayTransaction> {
    let response: Response;
    try {
      response = await fetch(
        `${this.config.apiBase.replace(/\/$/, '')}/transactions/${encodeURIComponent(id)}`,
        {
          headers: {
            Authorization: `Bearer ${this.config.publicKey}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
        },
      );
    } catch (error) {
      throw new ServiceUnavailableError('No se pudo consultar la transacción en Wompi.', {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new ServiceUnavailableError(
        `Wompi respondió con error ${response.status} al consultar la transacción.`,
      );
    }
    const body = (await response.json()) as { data?: unknown };
    const transaction = parseWompiTransaction(body.data);
    if (!transaction) {
      throw new ServiceUnavailableError('Wompi devolvió una transacción con formato inválido.');
    }
    return transaction;
  }
}
