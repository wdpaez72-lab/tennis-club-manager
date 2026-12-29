/**
 * Notification catalogue shared by the engine, templates, API and UI.
 * Events map 1:1 to template keys (so an event key also identifies the
 * template used for every channel). Categories group preferences: `account`,
 * `billing`, `scheduling` and `waitlist` are essential transactional messages
 * (always delivered in-app + email); `announcements` is the only non-essential
 * category members can opt out of per channel.
 */
export const NOTIFICATION_CATEGORIES = [
  'account',
  'billing',
  'scheduling',
  'waitlist',
  'announcements',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'whatsapp', 'sms'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** Channels delivered through an external provider (or skipped when unconfigured). */
export const EXTERNAL_CHANNELS = ['email', 'whatsapp', 'sms'] as const;
export type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number];

export const ESSENTIAL_CATEGORIES: readonly NotificationCategory[] = [
  'account',
  'billing',
  'scheduling',
  'waitlist',
];

export function isEssentialCategory(category: NotificationCategory): boolean {
  return ESSENTIAL_CATEGORIES.includes(category);
}

export const NOTIFICATION_TEMPLATE_KEYS = [
  'invitation',
  'welcome',
  'password_reset',
  'enrollment_confirmed',
  'enrollment_cancelled',
  'waitlist_offer',
  'waitlist_offer_expired',
  'booking_confirmed',
  'booking_cancelled',
  'booking_reminder',
  'session_reminder',
  'invoice_issued',
  'payment_due_soon',
  'payment_overdue',
  'payment_receipt',
  'announcement',
] as const;
export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

export const NOTIFICATION_EVENT_KEYS = NOTIFICATION_TEMPLATE_KEYS;
export type NotificationEventKey = NotificationTemplateKey;

export interface NotificationEventDefinition {
  category: NotificationCategory;
  essential: boolean;
  template: NotificationTemplateKey;
}

export const NOTIFICATION_EVENTS: Record<NotificationEventKey, NotificationEventDefinition> = {
  invitation: { category: 'account', essential: true, template: 'invitation' },
  welcome: { category: 'account', essential: true, template: 'welcome' },
  password_reset: { category: 'account', essential: true, template: 'password_reset' },
  enrollment_confirmed: {
    category: 'scheduling',
    essential: true,
    template: 'enrollment_confirmed',
  },
  enrollment_cancelled: {
    category: 'scheduling',
    essential: true,
    template: 'enrollment_cancelled',
  },
  waitlist_offer: { category: 'waitlist', essential: true, template: 'waitlist_offer' },
  waitlist_offer_expired: {
    category: 'waitlist',
    essential: true,
    template: 'waitlist_offer_expired',
  },
  booking_confirmed: { category: 'scheduling', essential: true, template: 'booking_confirmed' },
  booking_cancelled: { category: 'scheduling', essential: true, template: 'booking_cancelled' },
  booking_reminder: { category: 'scheduling', essential: true, template: 'booking_reminder' },
  session_reminder: { category: 'scheduling', essential: true, template: 'session_reminder' },
  invoice_issued: { category: 'billing', essential: true, template: 'invoice_issued' },
  payment_due_soon: { category: 'billing', essential: true, template: 'payment_due_soon' },
  payment_overdue: { category: 'billing', essential: true, template: 'payment_overdue' },
  payment_receipt: { category: 'billing', essential: true, template: 'payment_receipt' },
  announcement: { category: 'announcements', essential: false, template: 'announcement' },
};

export const DELIVERY_STATUSES = ['queued', 'sent', 'failed', 'skipped', 'dead'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  in_app: 'En la aplicación',
  email: 'Correo electrónico',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
};

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  account: 'Cuenta y seguridad',
  billing: 'Pagos y facturas',
  scheduling: 'Clases, reservas y recordatorios',
  waitlist: 'Lista de espera',
  announcements: 'Anuncios del club',
};

/** Effective values used by the UI/API when a user has no explicit preference row. */
export const DEFAULT_CHANNEL_PREFERENCES: Record<NotificationChannel, boolean> = {
  in_app: true,
  email: true,
  whatsapp: false,
  sms: false,
};
