import {
  extractErrorDetail,
  httpFailure,
  parseJsonField,
  PermanentDeliveryError,
  TransientDeliveryError,
  type FetchLike,
  type OutboundWhatsApp,
  type ProviderReadiness,
  type ProviderSendResult,
  type WhatsAppProvider,
} from './types';

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  /** Approved Meta template used for business-initiated notifications. */
  templateName: string;
  languageCode?: string;
  apiVersion?: string;
  apiBase?: string;
}

/** Meta WhatsApp Business Cloud API adapter (approved template message). */
export class MetaWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'whatsapp';
  private readonly apiVersion: string;
  private readonly apiBase: string;

  constructor(
    private readonly config: WhatsAppConfig,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {
    this.apiVersion = config.apiVersion ?? 'v20.0';
    this.apiBase = (config.apiBase ?? 'https://graph.facebook.com').replace(/\/$/, '');
  }

  checkReadiness(): ProviderReadiness {
    if (!this.config.accessToken || !this.config.phoneNumberId) {
      return {
        configured: false,
        reason: 'WhatsApp no configurado: faltan WHATSAPP_ACCESS_TOKEN y WHATSAPP_PHONE_NUMBER_ID.',
      };
    }
    if (!this.config.templateName) {
      return {
        configured: false,
        reason: 'WhatsApp no configurado: falta WHATSAPP_TEMPLATE_NAME.',
      };
    }
    return { configured: true };
  }

  async send(message: OutboundWhatsApp): Promise<ProviderSendResult> {
    const to = message.to.replace(/[^\d]/g, '');
    if (to.length < 8) {
      throw new PermanentDeliveryError('El número de WhatsApp no es válido.');
    }
    // Approved template parameters cannot contain line breaks/tabs or exceed
    // 1024 characters; collapse whitespace and truncate defensively.
    const parameter = message.body.replace(/\s+/g, ' ').trim().slice(0, 1024);
    const url = `${this.apiBase}/${this.apiVersion}/${this.config.phoneNumberId}/messages`;
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'template',
          template: {
            name: this.config.templateName,
            language: { code: this.config.languageCode ?? 'es' },
            components: [{ type: 'body', parameters: [{ type: 'text', text: parameter }] }],
          },
        }),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new TransientDeliveryError(`No se pudo conectar con WhatsApp: ${reason}`);
    }
    const raw = await response.text();
    if (!response.ok) {
      throw httpFailure(response.status, 'WhatsApp', extractErrorDetail(raw));
    }
    return { providerMessageId: parseJsonField(raw, ['messages', '0', 'id']) };
  }
}
