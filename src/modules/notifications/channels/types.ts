/** Shared contracts for notification channel providers (email, WhatsApp, SMS). */

export interface ProviderReadiness {
  configured: boolean;
  /** Spanish, user-facing reason shown in the admin delivery log when not configured. */
  reason?: string;
}

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface OutboundWhatsApp {
  to: string;
  /** Plain-text notification content; adapters map it to the approved template parameter. */
  body: string;
}

export interface OutboundSms {
  to: string;
  body: string;
}

export interface ProviderSendResult {
  providerMessageId: string | null;
}

export interface DeliveryProvider<TMessage> {
  readonly name: string;
  checkReadiness(): ProviderReadiness;
  send(message: TMessage): Promise<ProviderSendResult>;
}

export type EmailProvider = DeliveryProvider<OutboundEmail>;
export type WhatsAppProvider = DeliveryProvider<OutboundWhatsApp>;
export type SmsProvider = DeliveryProvider<OutboundSms>;

/** Retrying will not help (invalid address, rejected template, bad credentials). */
export class PermanentDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentDeliveryError';
  }
}

/** Transient failure (network, timeout, 429, 5xx): retry with backoff. */
export class TransientDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientDeliveryError';
  }
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Provider that is intentionally unavailable (missing configuration). */
export class UnconfiguredProvider<TMessage> implements DeliveryProvider<TMessage> {
  constructor(
    readonly name: string,
    private readonly reason: string,
  ) {}

  checkReadiness(): ProviderReadiness {
    return { configured: false, reason: this.reason };
  }

  async send(): Promise<ProviderSendResult> {
    throw new PermanentDeliveryError(this.reason);
  }
}

/** Classify an HTTP failure from a provider into permanent vs transient. */
export function httpFailure(status: number, provider: string, detail?: string): Error {
  const suffix = detail ? `: ${detail}` : '';
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return new TransientDeliveryError(
      `${provider} no está disponible temporalmente (HTTP ${status})${suffix}`,
    );
  }
  return new PermanentDeliveryError(`${provider} rechazó el envío (HTTP ${status})${suffix}`);
}

/** Extract a short error detail from a provider response body (never throws). */
export function extractErrorDetail(rawBody: string): string | undefined {
  const text = rawBody.trim();
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const candidate =
      (typeof parsed.message === 'string' && parsed.message) ||
      (typeof parsed.error === 'string' && parsed.error) ||
      (parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>).message
        : null) ||
      (typeof parsed.detail === 'string' && parsed.detail) ||
      null;
    if (typeof candidate === 'string' && candidate.trim()) return truncate(candidate.trim(), 240);
  } catch {
    // Not JSON; fall through to the plain text.
  }
  return truncate(text.replace(/\s+/g, ' '), 240);
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Read a nested string field from a provider JSON response (never throws). */
export function parseJsonField(rawBody: string, path: readonly string[]): string | null {
  try {
    let current: unknown = JSON.parse(rawBody);
    for (const key of path) {
      if (Array.isArray(current)) {
        current = current[Number(key)];
      } else if (current && typeof current === 'object') {
        current = (current as Record<string, unknown>)[key];
      } else {
        return null;
      }
    }
    return typeof current === 'string' && current.length > 0 ? current : null;
  } catch {
    return null;
  }
}
