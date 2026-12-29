import { describe, expect, it } from 'vitest';
import {
  ResendEmailProvider,
  SesEmailProvider,
  signAwsV4Request,
} from '@/modules/notifications/channels/email';
import { MetaWhatsAppProvider } from '@/modules/notifications/channels/whatsapp';
import { TwilioSmsProvider } from '@/modules/notifications/channels/sms';
import {
  PermanentDeliveryError,
  TransientDeliveryError,
  UnconfiguredProvider,
  type FetchLike,
} from '@/modules/notifications/channels/types';
import {
  buildPreferenceMatrix,
  decideChannel,
  defaultPreference,
  getEffectivePreference,
  isPreferenceEditable,
  preferenceKey,
  type PreferenceMap,
} from '@/modules/notifications/preferences';
import { deliveryRetryDelayMs, nextDeliveryAttemptAt } from '@/modules/notifications/retry';
import {
  escapeHtml,
  renderNotificationTemplate,
  renderTemplateString,
  resolveTemplateLocale,
  toEmailHtml,
} from '@/modules/notifications/templates/es-CO';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_TEMPLATE_KEYS,
} from '@/modules/notifications/types';

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function fakeFetch(
  responder: (url: string, init?: Parameters<FetchLike>[1]) => ReturnType<FetchLike>,
) {
  const calls: Array<{ url: string; init?: Parameters<FetchLike>[1] }> = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return responder(url, init);
  };
  return { calls, impl };
}

describe('notification templates (es-CO)', () => {
  it('catalogue maps every event to an existing template and marks announcements non-essential', () => {
    expect(Object.keys(NOTIFICATION_EVENTS).sort()).toEqual([...NOTIFICATION_TEMPLATE_KEYS].sort());
    for (const definition of Object.values(NOTIFICATION_EVENTS)) {
      expect(NOTIFICATION_TEMPLATE_KEYS).toContain(definition.template);
      expect(definition.essential).toBe(definition.category !== 'announcements');
    }
  });

  it('renders in-app title/body with Spanish placeholders and strips missing values', () => {
    const rendered = renderNotificationTemplate(
      'invoice_issued',
      'in_app',
      {
        recipientName: 'Ana Pérez',
        memberName: 'Ana Pérez',
        invoiceNumber: 'FAC-000042',
        totalLabel: '$ 1.300,00',
        dueDateLabel: '15/03/2026',
        link: '/invoices/abc',
      },
      'es-CO',
    );
    expect(rendered.title).toBe('Nueva factura FAC-000042');
    expect(rendered.body).toContain('Hola Ana Pérez');
    expect(rendered.body).toContain('FAC-000042');
    expect(rendered.body).toContain('$ 1.300,00');
    expect(rendered.body).toContain('15/03/2026');
    expect(rendered.body).not.toMatch(/\{[a-zA-Z0-9_]+\}/);
    expect(rendered.html).toBeUndefined();

    const missing = renderNotificationTemplate('payment_receipt', 'in_app', {}, 'es-CO');
    expect(missing.title).toBe('Recibo de pago');
    expect(missing.body).not.toContain('undefined');
    expect(missing.body).not.toMatch(/\{[a-zA-Z0-9_]+\}/);
    // Collapses double spaces left by empty placeholders.
    expect(missing.body).not.toContain('  ');
  });

  it('falls back to es-CO for unknown, language-only or missing locales', () => {
    expect(resolveTemplateLocale('es-CO')).toBe('es-CO');
    expect(resolveTemplateLocale('es')).toBe('es-CO');
    expect(resolveTemplateLocale('en-US')).toBe('es-CO');
    expect(resolveTemplateLocale('fr-FR')).toBe('es-CO');
    expect(resolveTemplateLocale(null)).toBe('es-CO');
    expect(resolveTemplateLocale('pt-BR')).toBe('es-CO');
    const data = { invoiceNumber: 'FAC-1', totalLabel: '$ 10', dueDateLabel: '01/01/2026' };
    expect(renderNotificationTemplate('invoice_issued', 'in_app', data, 'pt-BR')).toEqual(
      renderNotificationTemplate('invoice_issued', 'in_app', data, 'es-CO'),
    );
  });

  it('uses channel-specific bodies: email adds the action URL, SMS/WhatsApp stay compact', () => {
    const data = {
      organizationName: 'Club de Tenis',
      recipientName: 'Ana Pérez',
      invoiceNumber: 'FAC-000001',
      totalLabel: '$ 1.000,00',
      dueDateLabel: '15/03/2026',
      actionUrl: 'https://club.test/invoices/abc',
    };
    const email = renderNotificationTemplate('invoice_issued', 'email', data, 'es-CO');
    expect(email.title).toBe('Nueva factura FAC-000001 — Club de Tenis');
    expect(email.body).toContain('Hola Ana Pérez');
    expect(email.body).toContain('https://club.test/invoices/abc');
    expect(email.html).toContain('<!doctype html>');
    expect(email.html).toContain('Nueva factura FAC-000001');

    const sms = renderNotificationTemplate('invoice_issued', 'sms', data, 'es-CO');
    expect(sms.body).toBe(
      'Club de Tenis: nueva factura FAC-000001 por $ 1.000,00. Vence el 15/03/2026.',
    );
    expect(sms.html).toBeUndefined();

    const offer = renderNotificationTemplate(
      'waitlist_offer',
      'whatsapp',
      {
        organizationName: 'Club de Tenis',
        recipientName: 'Ana',
        programName: 'Clase principiantes',
        expiresAtLabel: 'mañana 10:00',
        actionUrl: 'https://club.test/classes/1',
      },
      'es-CO',
    );
    // No WhatsApp override for waitlist_offer → longBody with the action URL.
    expect(offer.body).toContain('Clase principiantes');
    expect(offer.body).toContain('https://club.test/classes/1');
  });

  it('escapes dynamic values in email HTML and supports a footer', () => {
    const title = 'Aviso <script>alert(1)</script>';
    const rendered = renderNotificationTemplate(
      'announcement',
      'email',
      {
        title,
        body: 'Hola <img src=x onerror=alert(1)> & "amigos"',
        organizationName: 'Club <b>Norte</b>',
      },
      'es-CO',
    );
    expect(rendered.title).toContain('<script>');
    expect(rendered.body).toContain('<img src=x onerror=alert(1)>');
    // HTML never contains raw dynamic markup.
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img');
    expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(rendered.html).toContain('&quot;amigos&quot;');
    expect(rendered.html).toContain('Club &lt;b&gt;Norte&lt;/b&gt;');
    expect(rendered.html).toContain('&amp;');

    expect(escapeHtml(`<a href="x">'y' & z</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;y&#39; &amp; z&lt;/a&gt;',
    );
    const html = toEmailHtml('Título <x>', 'Línea 1\nLínea 2\n\nPárrafo 2', { footer: 'Pie' });
    expect(html).toContain('<title>Título &lt;x&gt;</title>');
    expect(html).toContain('Línea 1<br>Línea 2');
    expect(html).toContain(
      '<p style="margin:0 0 14px;line-height:1.55;color:#1f2937">Párrafo 2</p>',
    );
    expect(html).toContain('>Pie</p>');
  });

  it('renders announcement templates per channel', () => {
    const data = {
      title: 'Cierre de canchas',
      body: 'El sábado estaremos en mantenimiento.',
      organizationName: 'Club de Tenis',
    };
    const inApp = renderNotificationTemplate('announcement', 'in_app', data, 'es-CO');
    expect(inApp).toEqual({
      title: 'Cierre de canchas',
      body: 'El sábado estaremos en mantenimiento.',
    });
    const email = renderNotificationTemplate('announcement', 'email', data, 'es-CO');
    expect(email.title).toBe('Cierre de canchas — Club de Tenis');
    expect(email.body).toContain('— Club de Tenis');
    const sms = renderNotificationTemplate('announcement', 'sms', data, 'es-CO');
    expect(sms.body).toBe(
      'Club de Tenis: Cierre de canchas. El sábado estaremos en mantenimiento.',
    );
  });

  it('renderTemplateString substitutes single pass and normalizes whitespace', () => {
    expect(
      renderTemplateString('Hola {name}, tienes {count} avisos', { name: 'Ana', count: 2 }),
    ).toBe('Hola Ana, tienes 2 avisos');
    expect(renderTemplateString('{a} {missing} {b}', { a: 'x', b: 'y' })).toBe('x y');
    // Values are not re-interpreted as templates.
    expect(renderTemplateString('{a}', { a: '{b}', b: 'nope' })).toBe('{b}');
    expect(renderTemplateString('lista: {items}', { items: ['a', 'b'] })).toBe('lista: a, b');
  });
});

describe('notification preferences & consent decisions', () => {
  it('defaults to in-app + email on and WhatsApp/SMS off for every category', () => {
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(defaultPreference(category, 'in_app')).toBe(true);
      expect(defaultPreference(category, 'email')).toBe(true);
      expect(defaultPreference(category, 'whatsapp')).toBe(false);
      expect(defaultPreference(category, 'sms')).toBe(false);
    }
    const overrides: PreferenceMap = { [preferenceKey('announcements', 'email')]: false };
    expect(getEffectivePreference(overrides, 'announcements', 'email')).toBe(false);
    expect(getEffectivePreference(overrides, 'announcements', 'in_app')).toBe(true);
    expect(getEffectivePreference(overrides, 'billing', 'email')).toBe(true);
    expect(getEffectivePreference(undefined, 'billing', 'sms')).toBe(false);
  });

  it('decides each channel according to org toggle, essentiality, consent and preference', () => {
    // Org channel disabled → never create/record anything for that channel.
    expect(
      decideChannel({
        category: 'billing',
        channel: 'email',
        essential: true,
        orgEnabled: false,
        preference: true,
      }),
    ).toBe('omit');

    // Essential in-app/email ignore opt-outs (always sent).
    for (const channel of ['in_app', 'email'] as const) {
      expect(
        decideChannel({
          category: 'billing',
          channel,
          essential: true,
          orgEnabled: true,
          preference: false,
        }),
      ).toBe('create');
    }

    // Non-essential (announcements) honors in-app/email opt-outs (recorded as skipped).
    expect(
      decideChannel({
        category: 'announcements',
        channel: 'email',
        essential: false,
        orgEnabled: true,
        preference: false,
      }),
    ).toBe('skip_preference');
    expect(
      decideChannel({
        category: 'announcements',
        channel: 'in_app',
        essential: false,
        orgEnabled: true,
        preference: true,
      }),
    ).toBe('create');

    // WhatsApp/SMS are consent-based: require explicit opt-in even for essentials.
    for (const channel of ['whatsapp', 'sms'] as const) {
      expect(
        decideChannel({
          category: 'scheduling',
          channel,
          essential: true,
          orgEnabled: true,
          preference: false,
        }),
      ).toBe('omit');
      expect(
        decideChannel({
          category: 'scheduling',
          channel,
          essential: true,
          orgEnabled: true,
          preference: true,
        }),
      ).toBe('create');
      expect(
        decideChannel({
          category: 'announcements',
          channel,
          essential: false,
          orgEnabled: false,
          preference: true,
        }),
      ).toBe('omit');
    }
  });

  it('locks essential in-app/email preferences and exposes editable opt-ins', () => {
    expect(isPreferenceEditable('billing', 'in_app')).toBe(false);
    expect(isPreferenceEditable('billing', 'email')).toBe(false);
    expect(isPreferenceEditable('billing', 'whatsapp')).toBe(true);
    expect(isPreferenceEditable('billing', 'sms')).toBe(true);
    for (const channel of NOTIFICATION_CHANNELS) {
      expect(isPreferenceEditable('announcements', channel)).toBe(true);
    }
    const matrix = buildPreferenceMatrix({
      [preferenceKey('announcements', 'email')]: false,
      [preferenceKey('scheduling', 'sms')]: true,
    });
    expect(matrix).toHaveLength(NOTIFICATION_CATEGORIES.length * NOTIFICATION_CHANNELS.length);
    const find = (category: string, channel: string) =>
      matrix.find((entry) => entry.category === category && entry.channel === channel)!;
    expect(find('billing', 'email')).toEqual({
      category: 'billing',
      channel: 'email',
      enabled: true,
      editable: false,
    });
    expect(find('announcements', 'email')).toEqual({
      category: 'announcements',
      channel: 'email',
      enabled: false,
      editable: true,
    });
    expect(find('scheduling', 'sms')).toEqual({
      category: 'scheduling',
      channel: 'sms',
      enabled: true,
      editable: true,
    });
    expect(find('waitlist', 'whatsapp').enabled).toBe(false);
  });
});

describe('delivery retry backoff', () => {
  it('grows 1m → 5m → 15m → 60m and caps at one hour', () => {
    expect(deliveryRetryDelayMs(1)).toBe(60_000);
    expect(deliveryRetryDelayMs(2)).toBe(5 * 60_000);
    expect(deliveryRetryDelayMs(3)).toBe(15 * 60_000);
    expect(deliveryRetryDelayMs(4)).toBe(60 * 60_000);
    expect(deliveryRetryDelayMs(5)).toBe(60 * 60_000);
    expect(deliveryRetryDelayMs(50)).toBe(60 * 60_000);
    expect(deliveryRetryDelayMs(0)).toBe(60_000);
    const now = new Date('2026-01-15T12:00:00.000Z');
    expect(nextDeliveryAttemptAt(now, 2).toISOString()).toBe('2026-01-15T12:05:00.000Z');
    expect(nextDeliveryAttemptAt(now, 10).toISOString()).toBe('2026-01-15T13:00:00.000Z');
  });
});

describe('email providers (mocked HTTP)', () => {
  it('Resend posts the payload with bearer auth and maps responses/errors', async () => {
    const { calls, impl } = fakeFetch(async () => jsonResponse(200, { id: 'email_123' }));
    const provider = new ResendEmailProvider(
      { apiKey: 're_test_key', from: 'Club <no-reply@club.test>', replyTo: 'hola@club.test' },
      impl,
    );
    expect(provider.checkReadiness()).toEqual({ configured: true });
    const result = await provider.send({
      to: 'ana@club.test',
      subject: 'Asunto',
      text: 'Texto plano',
      html: '<p>HTML</p>',
    });
    expect(result).toEqual({ providerMessageId: 'email_123' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.headers).toMatchObject({ authorization: 'Bearer re_test_key' });
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({
      from: 'Club <no-reply@club.test>',
      to: ['ana@club.test'],
      subject: 'Asunto',
      html: '<p>HTML</p>',
      text: 'Texto plano',
      reply_to: 'hola@club.test',
    });

    const reject422 = fakeFetch(async () =>
      jsonResponse(422, { message: 'The `to` field is invalid.' }),
    );
    await expect(
      new ResendEmailProvider({ apiKey: 'k', from: 'a@b.c' }, reject422.impl).send({
        to: 'bad',
        subject: 's',
        text: 't',
        html: 'h',
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof PermanentDeliveryError &&
        error.message.includes('HTTP 422') &&
        error.message.includes('invalid'),
    );

    const serverError = fakeFetch(async () => jsonResponse(503, 'upstream down'));
    await expect(
      new ResendEmailProvider({ apiKey: 'k', from: 'a@b.c' }, serverError.impl).send({
        to: 'ana@club.test',
        subject: 's',
        text: 't',
        html: 'h',
      }),
    ).rejects.toBeInstanceOf(TransientDeliveryError);

    const rateLimited = fakeFetch(async () => jsonResponse(429, { message: 'slow down' }));
    await expect(
      new ResendEmailProvider({ apiKey: 'k', from: 'a@b.c' }, rateLimited.impl).send({
        to: 'ana@club.test',
        subject: 's',
        text: 't',
        html: 'h',
      }),
    ).rejects.toBeInstanceOf(TransientDeliveryError);

    const offline: FetchLike = async () => {
      throw new Error('ECONNRESET');
    };
    await expect(
      new ResendEmailProvider({ apiKey: 'k', from: 'a@b.c' }, offline).send({
        to: 'ana@club.test',
        subject: 's',
        text: 't',
        html: 'h',
      }),
    ).rejects.toBeInstanceOf(TransientDeliveryError);

    expect(new ResendEmailProvider({ apiKey: '', from: 'a@b.c' }).checkReadiness()).toMatchObject({
      configured: false,
    });
    expect(new ResendEmailProvider({ apiKey: 'k', from: '' }).checkReadiness()).toMatchObject({
      configured: false,
    });
  });

  it('AWS SigV4 signing is deterministic and includes the security token when present', () => {
    const base = {
      method: 'POST',
      url: 'https://email.us-east-1.amazonaws.com/v2/email/outbound-emails',
      region: 'us-east-1',
      service: 'ses',
      headers: { 'content-type': 'application/json' },
      body: '{"hello":"world"}',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'secret-example-key',
      now: new Date('2026-01-15T12:00:00.000Z'),
    };
    const headers = signAwsV4Request(base);
    expect(headers['x-amz-date']).toBe('20260115T120000Z');
    expect(headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20260115\/us-east-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(signAwsV4Request(base).authorization).toBe(headers.authorization);
    const changedBody = signAwsV4Request({ ...base, body: '{"hello":"other"}' });
    expect(changedBody.authorization).not.toBe(headers.authorization);

    const withToken = signAwsV4Request({ ...base, sessionToken: 'session-token' });
    expect(withToken['x-amz-security-token']).toBe('session-token');
    expect(withToken.authorization).toContain('x-amz-security-token');
    expect(withToken.authorization).not.toBe(headers.authorization);
  });

  it('SES sends the v2 outbound email payload and maps failures', async () => {
    const { calls, impl } = fakeFetch(async () =>
      jsonResponse(200, { MessageId: 'ses-message-1' }),
    );
    const provider = new SesEmailProvider(
      {
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'secret',
        region: 'us-west-2',
        from: 'Club <no-reply@club.test>',
        replyTo: 'hola@club.test',
      },
      impl,
    );
    expect(provider.checkReadiness()).toEqual({ configured: true });
    const result = await provider.send({
      to: 'ana@club.test',
      subject: 'Hola',
      text: 'Texto',
      html: '<p>Html</p>',
    });
    expect(result).toEqual({ providerMessageId: 'ses-message-1' });
    expect(calls[0]!.url).toBe('https://email.us-west-2.amazonaws.com/v2/email/outbound-emails');
    expect(calls[0]!.init?.headers?.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//,
    );
    expect(calls[0]!.init?.headers?.authorization).toContain('/us-west-2/ses/aws4_request');
    const body = JSON.parse(calls[0]!.init!.body!);
    expect(body).toMatchObject({
      FromEmailAddress: 'Club <no-reply@club.test>',
      Destination: { ToAddresses: ['ana@club.test'] },
      ReplyToAddresses: ['hola@club.test'],
      Content: {
        Simple: {
          Subject: { Data: 'Hola', Charset: 'UTF-8' },
          Body: {
            Text: { Data: 'Texto', Charset: 'UTF-8' },
            Html: { Data: '<p>Html</p>', Charset: 'UTF-8' },
          },
        },
      },
    });

    const denied = fakeFetch(async () => jsonResponse(403, { message: 'AccessDeniedException' }));
    await expect(
      new SesEmailProvider(
        {
          accessKeyId: 'a',
          secretAccessKey: 'b',
          region: 'us-east-1',
          from: 'Club <no-reply@club.test>',
        },
        denied.impl,
      ).send({ to: 'ana@club.test', subject: 's', text: 't', html: 'h' }),
    ).rejects.toBeInstanceOf(PermanentDeliveryError);
    expect(
      new SesEmailProvider({
        accessKeyId: '',
        secretAccessKey: 'b',
        region: 'us-east-1',
        from: 'Club <no-reply@club.test>',
      }).checkReadiness().configured,
    ).toBe(false);
  });
});

describe('WhatsApp & SMS providers (mocked HTTP)', () => {
  it('WhatsApp Cloud API sends an approved template with a sanitized body parameter', async () => {
    const { calls, impl } = fakeFetch(async () =>
      jsonResponse(200, { messages: [{ id: 'wamid.123' }] }),
    );
    const provider = new MetaWhatsAppProvider(
      {
        accessToken: 'wa-token',
        phoneNumberId: 'PHONE_ID',
        templateName: 'club_notification',
      },
      impl,
    );
    expect(provider.checkReadiness()).toEqual({ configured: true });
    const longBody = `Hola   Ana:\n\nTu reserva   está confirmada\t${'x'.repeat(1200)}`;
    const result = await provider.send({ to: '+57 300 123-4567', body: longBody });
    expect(result).toEqual({ providerMessageId: 'wamid.123' });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v20.0/PHONE_ID/messages');
    expect(calls[0]!.init?.headers?.authorization).toBe('Bearer wa-token');
    const body = JSON.parse(calls[0]!.init!.body!);
    expect(body).toMatchObject({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '573001234567',
      type: 'template',
      template: {
        name: 'club_notification',
        language: { code: 'es' },
        components: [{ type: 'body', parameters: [{ type: 'text' }] }],
      },
    });
    const parameter = body.template.components[0].parameters[0].text as string;
    expect(parameter).toHaveLength(1024);
    expect(parameter).not.toMatch(/[\n\t]/);
    expect(parameter.startsWith('Hola Ana: Tu reserva está confirmada')).toBe(true);

    // Invalid phone number → permanent error without calling the provider.
    const noCall = fakeFetch(async () => jsonResponse(200, {}));
    await expect(
      new MetaWhatsAppProvider(
        { accessToken: 't', phoneNumberId: 'p', templateName: 'tpl' },
        noCall.impl,
      ).send({ to: '123', body: 'hola' }),
    ).rejects.toBeInstanceOf(PermanentDeliveryError);
    expect(noCall.calls).toHaveLength(0);

    const rejected = fakeFetch(async () =>
      jsonResponse(400, { error: { message: 'Template name does not exist' } }),
    );
    await expect(
      new MetaWhatsAppProvider(
        { accessToken: 't', phoneNumberId: 'p', templateName: 'tpl' },
        rejected.impl,
      ).send({ to: '+573001234567', body: 'hola' }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof PermanentDeliveryError && error.message.includes('Template name'),
    );

    const down = fakeFetch(async () => jsonResponse(500, { error: { message: 'oops' } }));
    await expect(
      new MetaWhatsAppProvider(
        { accessToken: 't', phoneNumberId: 'p', templateName: 'tpl' },
        down.impl,
      ).send({ to: '+573001234567', body: 'hola' }),
    ).rejects.toBeInstanceOf(TransientDeliveryError);

    expect(
      new MetaWhatsAppProvider({
        accessToken: '',
        phoneNumberId: 'p',
        templateName: 'tpl',
      }).checkReadiness(),
    ).toMatchObject({ configured: false });
  });

  it('Twilio SMS posts form-encoded params with basic auth and returns the sid', async () => {
    const { calls, impl } = fakeFetch(async () => jsonResponse(201, { sid: 'SM123' }));
    const provider = new TwilioSmsProvider(
      { accountSid: 'AC123', authToken: 'secret-token', fromNumber: '+15550001111' },
      impl,
    );
    expect(provider.checkReadiness()).toEqual({ configured: true });
    const result = await provider.send({ to: '+573001234567', body: 'Recordatorio de reserva' });
    expect(result).toEqual({ providerMessageId: 'SM123' });
    expect(calls[0]!.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect(calls[0]!.init?.headers?.authorization).toBe(
      `Basic ${Buffer.from('AC123:secret-token').toString('base64')}`,
    );
    expect(calls[0]!.init?.headers?.['content-type']).toBe('application/x-www-form-urlencoded');
    const params = new URLSearchParams(calls[0]!.init!.body!);
    expect(params.get('To')).toBe('+573001234567');
    expect(params.get('From')).toBe('+15550001111');
    expect(params.get('Body')).toBe('Recordatorio de reserva');

    const unauthorized = fakeFetch(async () => jsonResponse(401, { message: 'Authenticate' }));
    await expect(
      new TwilioSmsProvider(
        { accountSid: 'AC123', authToken: 'bad', fromNumber: '+1555' },
        unauthorized.impl,
      ).send({ to: '+573001234567', body: 'x' }),
    ).rejects.toBeInstanceOf(PermanentDeliveryError);

    const unavailable = fakeFetch(async () => jsonResponse(503, 'unavailable'));
    await expect(
      new TwilioSmsProvider(
        { accountSid: 'AC123', authToken: 't', fromNumber: '+1555' },
        unavailable.impl,
      ).send({ to: '+573001234567', body: 'x' }),
    ).rejects.toBeInstanceOf(TransientDeliveryError);

    expect(
      new TwilioSmsProvider({ accountSid: 'AC1', authToken: '', fromNumber: '+1' }).checkReadiness()
        .configured,
    ).toBe(false);
  });

  it('unconfigured providers report a Spanish reason and never send', async () => {
    const provider = new UnconfiguredProvider(
      'email',
      'Correo no configurado: falta RESEND_API_KEY.',
    );
    expect(provider.checkReadiness()).toEqual({
      configured: false,
      reason: 'Correo no configurado: falta RESEND_API_KEY.',
    });
    await expect(provider.send()).rejects.toBeInstanceOf(PermanentDeliveryError);
  });
});
