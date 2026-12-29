import {
  extractErrorDetail,
  httpFailure,
  parseJsonField,
  TransientDeliveryError,
  type FetchLike,
  type OutboundSms,
  type ProviderReadiness,
  type ProviderSendResult,
  type SmsProvider,
} from './types';

export interface TwilioSmsConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string;
  apiBase?: string;
}

/** Twilio Programmable SMS adapter (Messages REST API, form-encoded). */
export class TwilioSmsProvider implements SmsProvider {
  readonly name = 'twilio';
  private readonly apiBase: string;

  constructor(
    private readonly config: TwilioSmsConfig,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {
    this.apiBase = (config.apiBase ?? 'https://api.twilio.com').replace(/\/$/, '');
  }

  checkReadiness(): ProviderReadiness {
    if (!this.config.accountSid || !this.config.authToken || !this.config.fromNumber) {
      return {
        configured: false,
        reason: 'SMS no configurado: faltan SMS_ACCOUNT_SID, SMS_AUTH_TOKEN y SMS_FROM_NUMBER.',
      };
    }
    return { configured: true };
  }

  async send(message: OutboundSms): Promise<ProviderSendResult> {
    const to = message.to.trim();
    if (!to) throw new TransientDeliveryError('El destinatario SMS está vacío.');
    const url = `${this.apiBase}/2010-04-01/Accounts/${encodeURIComponent(
      this.config.accountSid,
    )}/Messages.json`;
    const body = new URLSearchParams({
      To: to,
      From: this.config.fromNumber,
      Body: message.body.slice(0, 1600),
    }).toString();
    const credentials = Buffer.from(
      `${this.config.accountSid}:${this.config.authToken}`,
      'utf8',
    ).toString('base64');
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          authorization: `Basic ${credentials}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new TransientDeliveryError(`No se pudo conectar con el proveedor SMS: ${reason}`);
    }
    const raw = await response.text();
    if (!response.ok) {
      throw httpFailure(response.status, 'SMS', extractErrorDetail(raw));
    }
    return { providerMessageId: parseJsonField(raw, ['sid']) };
  }
}
