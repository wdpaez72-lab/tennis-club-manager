import type { NotificationChannel, NotificationTemplateKey } from '@/modules/notifications/types';

/**
 * Spanish (Colombia) notification templates.
 *
 * Every template is keyed by template/event key and rendered per channel:
 * - `inApp`: inbox title/body (the UI renders `data.link` as a button).
 * - `email`, `sms`, `whatsapp`: default to `longBody` (which appends
 *   `{actionUrl}`) or the compact `smsBody`. Placeholders use `{name}` tokens;
 *   unknown/missing values render as an empty string (never `"undefined"`).
 */
export const DEFAULT_TEMPLATE_LOCALE = 'es-CO';
export const SUPPORTED_TEMPLATE_LOCALES = ['es-CO'] as const;

export interface TemplateDefinition {
  /** Inbox title; also the default email subject. */
  title: string;
  /** Inbox body (no action URL). */
  body: string;
  /** Email/SMS/WhatsApp body; defaults to `body` + action URL. */
  longBody?: string;
  emailSubject?: string;
  smsBody?: string;
  whatsappBody?: string;
}

const TEMPLATES: Record<NotificationTemplateKey, TemplateDefinition> = {
  invitation: {
    title: 'Invitación a {organizationName}',
    body: 'Te invitaron a unirte a {organizationName} como {roleLabel}. Activa tu cuenta con el enlace de invitación (vence el {expiresAtLabel}).',
    longBody:
      'Hola {recipientName}:\n\nTe invitaron a unirte a {organizationName} como {roleLabel}. Abre este enlace para activar tu cuenta (vence el {expiresAtLabel}):\n\n{actionUrl}\n\nSi no esperabas esta invitación, puedes ignorar este mensaje.',
    smsBody: '{organizationName}: activa tu cuenta como {roleLabel} con {actionUrl}',
    whatsappBody:
      '{organizationName}: te invitaron a unirte como {roleLabel}. Activa tu cuenta aquí: {actionUrl}',
  },
  welcome: {
    title: 'Te damos la bienvenida a {organizationName}',
    body: 'Hola {name}: tu cuenta está activa. Ya puedes consultar tus clases, reservas, facturas y pagos desde el portal del club.',
    longBody:
      'Hola {name}:\n\nTe damos la bienvenida a {organizationName}. Tu cuenta ya está activa y puedes consultar tus clases, reservas, facturas y pagos desde el portal:\n\n{actionUrl}',
  },
  password_reset: {
    title: 'Restablece tu contraseña',
    body: 'Hola {name}: recibimos una solicitud para restablecer tu contraseña en {organizationName}. El enlace vence en {expiresInMinutes} minutos.',
    longBody:
      'Hola {name}:\n\nRecibimos una solicitud para restablecer tu contraseña en {organizationName}. Usa este enlace (vence en {expiresInMinutes} minutos):\n\n{actionUrl}\n\nSi no solicitaste este cambio, ignora este mensaje; tu contraseña actual sigue funcionando.',
    emailSubject: 'Restablece tu contraseña — {organizationName}',
    smsBody: '{organizationName}: restablece tu contraseña con {actionUrl}',
  },
  enrollment_confirmed: {
    title: 'Inscripción confirmada: {programName}',
    body: 'Hola {recipientName}: tu inscripción a {programName} quedó confirmada. Valor: {priceLabel}.',
    longBody:
      'Hola {recipientName}:\n\nTu inscripción a {programName} quedó confirmada. Valor: {priceLabel}.\n\nConsulta los detalles en el portal:\n\n{actionUrl}',
    emailSubject: 'Inscripción confirmada: {programName}',
    smsBody: '{organizationName}: inscripción confirmada en {programName}. {actionUrl}',
  },
  enrollment_cancelled: {
    title: 'Inscripción cancelada: {programName}',
    body: 'Hola {recipientName}: tu inscripción a {programName} fue cancelada. Si aplica un reembolso o nota crédito, el club se pondrá en contacto contigo.',
    longBody:
      'Hola {recipientName}:\n\nTu inscripción a {programName} fue cancelada. Si aplica un reembolso o nota crédito, el club se pondrá en contacto contigo.\n\n{actionUrl}',
    smsBody: '{organizationName}: tu inscripción a {programName} fue cancelada.',
  },
  waitlist_offer: {
    title: 'Se liberó un cupo en {programName}',
    body: 'Hola {recipientName}: tienes un cupo disponible en {programName}. Acéptalo antes del {expiresAtLabel}.',
    longBody:
      'Hola {recipientName}:\n\nSe liberó un cupo en {programName}. Puedes aceptarlo antes del {expiresAtLabel} desde el portal:\n\n{actionUrl}',
    emailSubject: 'Cupo disponible en {programName}',
    smsBody:
      '{organizationName}: cupo disponible en {programName}. Acéptalo antes del {expiresAtLabel}.',
  },
  waitlist_offer_expired: {
    title: 'Tu oferta de cupo expiró',
    body: 'Hola {recipientName}: la oferta de cupo para {programName} expiró el {expiresAtLabel}. Puedes volver a unirte a la lista de espera si aún te interesa.',
    longBody:
      'Hola {recipientName}:\n\nLa oferta de cupo para {programName} expiró el {expiresAtLabel}. Si aún te interesa el programa, puedes volver a unirte a la lista de espera:\n\n{actionUrl}',
    emailSubject: 'Tu oferta de cupo expiró: {programName}',
  },
  booking_confirmed: {
    title: 'Reserva confirmada',
    body: 'Hola {recipientName}: tu reserva de {kindLabel} en {resourceName} quedó confirmada para el {startsAtLabel}. Valor: {priceLabel}.',
    longBody:
      'Hola {recipientName}:\n\nTu reserva de {kindLabel} en {resourceName} quedó confirmada para el {startsAtLabel}. Valor: {priceLabel}.\n\nConsulta tu agenda:\n\n{actionUrl}',
    emailSubject: 'Reserva confirmada: {resourceName} · {startsAtLabel}',
    smsBody:
      '{organizationName}: reserva confirmada en {resourceName} el {startsAtLabel}. {actionUrl}',
  },
  booking_cancelled: {
    title: 'Reserva cancelada',
    body: 'Hola {recipientName}: tu reserva de {kindLabel} en {resourceName} del {startsAtLabel} fue cancelada.{lateNote}',
    longBody:
      'Hola {recipientName}:\n\nTu reserva de {kindLabel} en {resourceName} del {startsAtLabel} fue cancelada.{lateNote}\n\nConsulta tu agenda:\n\n{actionUrl}',
    emailSubject: 'Reserva cancelada: {resourceName} · {startsAtLabel}',
    smsBody: '{organizationName}: tu reserva en {resourceName} del {startsAtLabel} fue cancelada.',
  },
  booking_reminder: {
    title: 'Recordatorio de reserva',
    body: 'Hola {recipientName}: te recordamos tu reserva de {kindLabel} en {resourceName} el {startsAtLabel}.',
    longBody:
      'Hola {recipientName}:\n\nTe recordamos tu reserva de {kindLabel} en {resourceName} el {startsAtLabel}.\n\nConsulta tu agenda:\n\n{actionUrl}',
    emailSubject: 'Recordatorio: {resourceName} · {startsAtLabel}',
    smsBody: '{organizationName}: recordatorio de reserva en {resourceName} el {startsAtLabel}.',
  },
  session_reminder: {
    title: 'Recordatorio de clase: {programName}',
    body: 'Hola {recipientName}: te recordamos tu clase {programName} el {startsAtLabel} en {facilityName}.',
    longBody:
      'Hola {recipientName}:\n\nTe recordamos tu clase {programName} el {startsAtLabel} en {facilityName}.\n\nConsulta los detalles:\n\n{actionUrl}',
    emailSubject: 'Recordatorio de clase: {programName} · {startsAtLabel}',
    smsBody:
      '{organizationName}: recordatorio de {programName} el {startsAtLabel} en {facilityName}.',
  },
  invoice_issued: {
    title: 'Nueva factura {invoiceNumber}',
    body: 'Hola {recipientName}: el club emitió la factura {invoiceNumber} por {totalLabel}, con vencimiento el {dueDateLabel}. Puedes pagarla en línea desde el portal.',
    longBody:
      'Hola {recipientName}:\n\nEl club emitió la factura {invoiceNumber} por {totalLabel}, con vencimiento el {dueDateLabel}.\n\nConsulta y paga tu factura en línea:\n\n{actionUrl}',
    emailSubject: 'Nueva factura {invoiceNumber} — {organizationName}',
    smsBody:
      '{organizationName}: nueva factura {invoiceNumber} por {totalLabel}. Vence el {dueDateLabel}.',
  },
  payment_due_soon: {
    title: 'Tu factura {invoiceNumber} está por vencer',
    body: 'Hola {recipientName}: la factura {invoiceNumber} con saldo {balanceLabel} vence el {dueDateLabel}.',
    longBody:
      'Hola {recipientName}:\n\nTe recordamos que la factura {invoiceNumber} con saldo {balanceLabel} vence el {dueDateLabel}.\n\nPaga en línea o revisa tu factura:\n\n{actionUrl}',
    emailSubject: 'Factura {invoiceNumber} por vencer el {dueDateLabel}',
    smsBody:
      '{organizationName}: factura {invoiceNumber} por vencer el {dueDateLabel}. Saldo {balanceLabel}.',
  },
  payment_overdue: {
    title: 'Tu factura {invoiceNumber} está vencida',
    body: 'Hola {recipientName}: la factura {invoiceNumber} con saldo {balanceLabel} venció el {dueDateLabel} ({daysOverdueLabel}). Regulariza tu pago para evitar suspensiones.',
    longBody:
      'Hola {recipientName}:\n\nLa factura {invoiceNumber} con saldo {balanceLabel} venció el {dueDateLabel} ({daysOverdueLabel}). Regulariza tu pago para evitar la suspensión de tus servicios.\n\nPaga en línea o revisa tu factura:\n\n{actionUrl}',
    emailSubject: 'Factura vencida {invoiceNumber} — {organizationName}',
    smsBody: '{organizationName}: factura {invoiceNumber} vencida. Saldo {balanceLabel}.',
  },
  payment_receipt: {
    title: 'Recibo de pago {receiptNumber}',
    body: 'Hola {recipientName}: registramos tu pago por {amountLabel} con método {methodLabel}. Recibo: {receiptNumber}.',
    longBody:
      'Hola {recipientName}:\n\nRegistramos tu pago por {amountLabel} con método {methodLabel}. Tu recibo es {receiptNumber}.\n\nConsulta o descarga tu recibo:\n\n{actionUrl}',
    emailSubject: 'Recibo de pago {receiptNumber} — {organizationName}',
    smsBody: '{organizationName}: recibimos tu pago de {amountLabel}. Recibo {receiptNumber}.',
  },
  announcement: {
    title: '{title}',
    body: '{body}',
    longBody: '{body}\n\n— {organizationName}',
    emailSubject: '{title} — {organizationName}',
    smsBody: '{organizationName}: {title}. {body}',
    whatsappBody: '{organizationName}: {title}\n\n{body}',
  },
};

const TEMPLATE_CATALOG: Record<string, Record<string, TemplateDefinition>> = {
  'es-CO': TEMPLATES,
};

export function resolveTemplateLocale(locale: string | null | undefined): string {
  if (!locale) return DEFAULT_TEMPLATE_LOCALE;
  if ((SUPPORTED_TEMPLATE_LOCALES as readonly string[]).includes(locale)) return locale;
  // Language-only tags (e.g. "es") fall back to the Spanish catalog.
  if (locale.toLowerCase().startsWith('es')) return DEFAULT_TEMPLATE_LOCALE;
  return DEFAULT_TEMPLATE_LOCALE;
}

export function getTemplateDefinition(
  templateKey: NotificationTemplateKey,
  locale?: string | null,
): TemplateDefinition {
  const catalog = TEMPLATE_CATALOG[resolveTemplateLocale(locale)] ?? TEMPLATES;
  return catalog[templateKey] ?? TEMPLATES[templateKey];
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(stringifyValue).join(', ');
  return '';
}

/**
 * Replace `{placeholder}` tokens (single pass) with values from `data`.
 * Missing/empty values render as an empty string so templates never leak
 * `"undefined"`. Output is plain text; escape with `escapeHtml` before
 * embedding in HTML.
 */
export function renderTemplateString(
  template: string,
  data: Record<string, unknown> | null | undefined,
): string {
  const values = data ?? {};
  return template
    .replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => stringifyValue(values[key]))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RenderedEmailHtmlOptions {
  /** Optional preheader / footer lines (plain text). */
  footer?: string;
}

/** Minimal, dependency-free HTML email built from already-rendered plain text. */
export function toEmailHtml(
  subject: string,
  bodyText: string,
  options: RenderedEmailHtmlOptions = {},
): string {
  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 14px;line-height:1.55;color:#1f2937">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
  const footer = options.footer
    ? `<p style="margin:22px 0 0;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">${escapeHtml(options.footer)}</p>`
    : '';
  return [
    '<!doctype html>',
    '<html lang="es">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">',
    `<h1 style="margin:0 0 18px;font-size:20px;line-height:1.3;color:#0f3d2e">${escapeHtml(subject)}</h1>`,
    paragraphs,
    footer,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
}

export interface RenderedNotification {
  /** Inbox/subject title (plain text). */
  title: string;
  /** Channel-specific plain-text body. */
  body: string;
  /** Only for the `email` channel: safe HTML version of the body. */
  html?: string;
}

/**
 * Render a notification template for a channel + locale. Unknown locales fall
 * back to `es-CO`. Placeholder values are plain text; HTML is produced only
 * for email and escapes every dynamic value.
 */
export function renderNotificationTemplate(
  templateKey: NotificationTemplateKey,
  channel: NotificationChannel,
  data: Record<string, unknown> | null | undefined,
  locale?: string | null,
): RenderedNotification {
  const definition = getTemplateDefinition(templateKey, locale);
  const titleTemplate =
    definition.emailSubject && channel === 'email' ? definition.emailSubject : definition.title;
  const title = renderTemplateString(titleTemplate, data);

  if (channel === 'in_app') {
    return {
      title: renderTemplateString(definition.title, data),
      body: renderTemplateString(definition.body, data),
    };
  }

  const withLink = `${definition.body}\n\n{actionUrl}`;
  let bodyTemplate = definition.longBody ?? withLink;
  if (channel === 'sms' && definition.smsBody) bodyTemplate = definition.smsBody;
  if (channel === 'whatsapp' && definition.whatsappBody) bodyTemplate = definition.whatsappBody;
  const body = renderTemplateString(bodyTemplate, data);

  if (channel === 'email') {
    const html = toEmailHtml(title, body, {
      footer: typeof data?.organizationName === 'string' ? data.organizationName : undefined,
    });
    return { title, body, html };
  }
  return { title, body };
}
