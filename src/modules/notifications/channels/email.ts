import { createHash, createHmac } from 'node:crypto';
import {
  extractErrorDetail,
  httpFailure,
  PermanentDeliveryError,
  TransientDeliveryError,
  type EmailProvider,
  type FetchLike,
  type OutboundEmail,
  type ProviderReadiness,
  type ProviderSendResult,
} from './types';

async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: Parameters<FetchLike>[1]) {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new TransientDeliveryError(`No se pudo conectar con el proveedor de correo: ${message}`);
  }
}

export interface ResendConfig {
  apiKey: string;
  from: string;
  replyTo?: string;
  apiBase?: string;
}

/** Resend HTTP API adapter (`POST {base}/emails`). */
export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';
  private readonly apiBase: string;

  constructor(
    private readonly config: ResendConfig,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {
    this.apiBase = (config.apiBase ?? 'https://api.resend.com').replace(/\/$/, '');
  }

  checkReadiness(): ProviderReadiness {
    if (!this.config.apiKey) {
      return { configured: false, reason: 'Correo no configurado: falta RESEND_API_KEY.' };
    }
    if (!this.config.from) {
      return { configured: false, reason: 'Correo no configurado: falta EMAIL_FROM.' };
    }
    return { configured: true };
  }

  async send(message: OutboundEmail): Promise<ProviderSendResult> {
    const response = await fetchWithTimeout(this.fetchImpl, `${this.apiBase}/emails`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(this.config.replyTo ? { reply_to: this.config.replyTo } : {}),
      }),
    });
    const raw = await response.text();
    if (!response.ok) {
      throw httpFailure(response.status, 'Resend', extractErrorDetail(raw));
    }
    let id: string | null = null;
    try {
      const parsed = JSON.parse(raw) as { id?: unknown };
      if (typeof parsed.id === 'string' && parsed.id) id = parsed.id;
    } catch {
      id = null;
    }
    return { providerMessageId: id };
  }
}

export interface SesConfig {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  from: string;
  replyTo?: string;
  /** Override for tests/local emulators; defaults to `https://email.{region}.amazonaws.com`. */
  apiBase?: string;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/**
 * Sign an AWS API Gateway-style request with Signature Version 4.
 * Exported for unit tests of the canonical request/signature headers.
 */
export function signAwsV4Request(input: {
  method: string;
  url: string;
  region: string;
  service: string;
  headers: Record<string, string>;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}): Record<string, string> {
  const url = new URL(input.url);
  const now = input.now ?? new Date();
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.body);

  const headers: Record<string, string> = {
    ...input.headers,
    host: url.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
  };
  if (input.sessionToken) headers['x-amz-security-token'] = input.sessionToken;

  const normalized = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value.trim()]),
  );
  const signedHeaderKeys = Object.keys(normalized).sort();
  const canonicalHeaders = signedHeaderKeys
    .map((key) => `${key}:${normalized[key]!.replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = signedHeaderKeys.join(';');
  const canonicalQuery = [...url.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  const canonicalRequest = [
    input.method.toUpperCase(),
    url.pathname || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), input.region), input.service),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}

/** Amazon SES v2 HTTP API adapter (`POST /v2/email/outbound-emails`). */
export class SesEmailProvider implements EmailProvider {
  readonly name = 'ses';

  constructor(
    private readonly config: SesConfig,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {}

  checkReadiness(): ProviderReadiness {
    if (!this.config.accessKeyId || !this.config.secretAccessKey) {
      return {
        configured: false,
        reason: 'Correo no configurado: faltan AWS_ACCESS_KEY_ID y AWS_SECRET_ACCESS_KEY para SES.',
      };
    }
    if (!this.config.from) {
      return { configured: false, reason: 'Correo no configurado: falta EMAIL_FROM.' };
    }
    return { configured: true };
  }

  async send(message: OutboundEmail): Promise<ProviderSendResult> {
    const base = (
      this.config.apiBase ?? `https://email.${this.config.region}.amazonaws.com`
    ).replace(/\/$/, '');
    const url = `${base}/v2/email/outbound-emails`;
    const body = JSON.stringify({
      FromEmailAddress: this.config.from,
      Destination: { ToAddresses: [message.to] },
      ...(this.config.replyTo ? { ReplyToAddresses: [this.config.replyTo] } : {}),
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: {
            Html: { Data: message.html, Charset: 'UTF-8' },
            Text: { Data: message.text, Charset: 'UTF-8' },
          },
        },
      },
    });
    const headers = signAwsV4Request({
      method: 'POST',
      url,
      region: this.config.region,
      service: 'ses',
      headers: { 'content-type': 'application/json' },
      body,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      sessionToken: this.config.sessionToken,
    });
    const response = await fetchWithTimeout(this.fetchImpl, url, {
      method: 'POST',
      headers,
      body,
    });
    const raw = await response.text();
    if (!response.ok) {
      throw httpFailure(response.status, 'Amazon SES', extractErrorDetail(raw));
    }
    let id: string | null = null;
    try {
      const parsed = JSON.parse(raw) as { MessageId?: unknown };
      if (typeof parsed.MessageId === 'string' && parsed.MessageId) id = parsed.MessageId;
    } catch {
      id = null;
    }
    return { providerMessageId: id };
  }
}

export { PermanentDeliveryError };
