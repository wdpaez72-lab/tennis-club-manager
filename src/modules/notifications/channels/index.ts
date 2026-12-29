import { getServerEnv, type ServerEnv } from '@/lib/env';
import { MetaWhatsAppProvider } from './whatsapp';
import { ResendEmailProvider, SesEmailProvider } from './email';
import { TwilioSmsProvider } from './sms';
import {
  UnconfiguredProvider,
  type EmailProvider,
  type SmsProvider,
  type WhatsAppProvider,
} from './types';

export * from './types';

export interface ChannelProviderOverrides {
  email?: EmailProvider;
  whatsapp?: WhatsAppProvider;
  sms?: SmsProvider;
}

let overrides: ChannelProviderOverrides | null = null;

/**
 * Test helper: replace the configured providers (e.g. fakes backed by an
 * in-memory fetch). Pass `null` to restore the env-based factory.
 */
export function setChannelProvidersForTesting(next: ChannelProviderOverrides | null): void {
  overrides = next;
}

function buildEmailProvider(env: ServerEnv): EmailProvider {
  const provider =
    env.EMAIL_PROVIDER ??
    (env.RESEND_API_KEY
      ? 'resend'
      : env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
        ? 'ses'
        : null);
  if (!provider) {
    return new UnconfiguredProvider(
      'email',
      'Correo no configurado: define RESEND_API_KEY (o credenciales de AWS SES) y EMAIL_FROM.',
    );
  }
  if (!env.EMAIL_FROM) {
    return new UnconfiguredProvider(
      'email',
      `Correo no configurado: falta EMAIL_FROM para ${provider}.`,
    );
  }
  if (provider === 'resend') {
    if (!env.RESEND_API_KEY) {
      return new UnconfiguredProvider('email', 'Correo no configurado: falta RESEND_API_KEY.');
    }
    return new ResendEmailProvider({
      apiKey: env.RESEND_API_KEY,
      from: env.EMAIL_FROM,
      replyTo: env.EMAIL_REPLY_TO,
      apiBase: env.RESEND_API_BASE,
    });
  }
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) {
    return new UnconfiguredProvider(
      'email',
      'Correo no configurado: faltan AWS_ACCESS_KEY_ID y AWS_SECRET_ACCESS_KEY para SES.',
    );
  }
  return new SesEmailProvider({
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    sessionToken: env.AWS_SESSION_TOKEN,
    region: env.AWS_REGION,
    from: env.EMAIL_FROM,
    replyTo: env.EMAIL_REPLY_TO,
    apiBase: env.SES_API_BASE,
  });
}

function buildWhatsAppProvider(env: ServerEnv): WhatsAppProvider {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    return new UnconfiguredProvider(
      'whatsapp',
      'WhatsApp no configurado: faltan WHATSAPP_ACCESS_TOKEN y WHATSAPP_PHONE_NUMBER_ID.',
    );
  }
  return new MetaWhatsAppProvider({
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    templateName: env.WHATSAPP_TEMPLATE_NAME,
    apiVersion: env.WHATSAPP_API_VERSION,
    apiBase: env.WHATSAPP_API_BASE,
  });
}

function buildSmsProvider(env: ServerEnv): SmsProvider {
  if (!env.SMS_ACCOUNT_SID || !env.SMS_AUTH_TOKEN || !env.SMS_FROM_NUMBER) {
    return new UnconfiguredProvider(
      'sms',
      'SMS no configurado: faltan SMS_ACCOUNT_SID, SMS_AUTH_TOKEN y SMS_FROM_NUMBER.',
    );
  }
  return new TwilioSmsProvider({
    accountSid: env.SMS_ACCOUNT_SID,
    authToken: env.SMS_AUTH_TOKEN,
    fromNumber: env.SMS_FROM_NUMBER,
    apiBase: env.SMS_API_BASE,
  });
}

export function getEmailProvider(): EmailProvider {
  if (overrides?.email) return overrides.email;
  return buildEmailProvider(getServerEnv());
}

export function getWhatsAppProvider(): WhatsAppProvider {
  if (overrides?.whatsapp) return overrides.whatsapp;
  return buildWhatsAppProvider(getServerEnv());
}

export function getSmsProvider(): SmsProvider {
  if (overrides?.sms) return overrides.sms;
  return buildSmsProvider(getServerEnv());
}

export interface ProviderStatus {
  provider: string;
  configured: boolean;
  reason?: string;
}

export interface ChannelReadiness {
  email: ProviderStatus;
  whatsapp: ProviderStatus;
  sms: ProviderStatus;
}

/** Readiness of one external channel provider (env-based or test override). */
export function checkExternalChannel(channel: 'email' | 'whatsapp' | 'sms'): ProviderStatus {
  if (channel === 'email') {
    const provider = getEmailProvider();
    return { provider: provider.name, ...provider.checkReadiness() };
  }
  if (channel === 'whatsapp') {
    const provider = getWhatsAppProvider();
    return { provider: provider.name, ...provider.checkReadiness() };
  }
  const provider = getSmsProvider();
  return { provider: provider.name, ...provider.checkReadiness() };
}

/** Provider readiness snapshot for the admin delivery log / status endpoints. */
export function getChannelsReadiness(): ChannelReadiness {
  const email = getEmailProvider();
  const whatsapp = getWhatsAppProvider();
  const sms = getSmsProvider();
  const emailState = email.checkReadiness();
  const whatsappState = whatsapp.checkReadiness();
  const smsState = sms.checkReadiness();
  return {
    email: { provider: email.name, ...emailState },
    whatsapp: { provider: whatsapp.name, ...whatsappState },
    sms: { provider: sms.name, ...smsState },
  };
}
