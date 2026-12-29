import {
  DEFAULT_CHANNEL_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  isEssentialCategory,
  type NotificationCategory,
  type NotificationChannel,
} from './types';

export { isEssentialCategory };

export type PreferenceKey = `${NotificationCategory}:${NotificationChannel}`;
export type PreferenceMap = Partial<Record<PreferenceKey, boolean>>;

export function preferenceKey(
  category: NotificationCategory,
  channel: NotificationChannel,
): PreferenceKey {
  return `${category}:${channel}`;
}

/** Default preference before any explicit user choice (in-app + email on, WhatsApp/SMS off). */
export function defaultPreference(
  category: NotificationCategory,
  channel: NotificationChannel,
): boolean {
  void category;
  return DEFAULT_CHANNEL_PREFERENCES[channel];
}

export function getEffectivePreference(
  overrides: PreferenceMap | null | undefined,
  category: NotificationCategory,
  channel: NotificationChannel,
): boolean {
  const value = overrides?.[preferenceKey(category, channel)];
  return typeof value === 'boolean' ? value : defaultPreference(category, channel);
}

/**
 * Essential transactional categories always deliver in-app + email; users can
 * only opt in/out of WhatsApp and SMS for them. Non-essential categories
 * (announcements) let users toggle every channel.
 */
export function isPreferenceEditable(
  category: NotificationCategory,
  channel: NotificationChannel,
): boolean {
  if (!isEssentialCategory(category)) return true;
  return channel === 'whatsapp' || channel === 'sms';
}

export type ChannelDecision = 'create' | 'skip_preference' | 'omit';

/**
 * Decide what to do with one recipient/channel pair:
 * - Org-level channel toggle off → `omit` (no delivery row at all).
 * - Essential messages ignore preference opt-outs for in-app/email.
 * - WhatsApp/SMS require an explicit opt-in (`enabled === true`); otherwise
 *   the channel is omitted entirely (no noisy skipped rows).
 * - Non-essential in-app/email disabled by the user → a `skipped` delivery
 *   row is recorded so the opt-out is visible in the admin delivery log.
 */
export function decideChannel(input: {
  category: NotificationCategory;
  channel: NotificationChannel;
  essential: boolean;
  orgEnabled: boolean;
  preference: boolean;
}): ChannelDecision {
  const { channel, essential, orgEnabled, preference } = input;
  if (!orgEnabled) return 'omit';
  if (channel === 'whatsapp' || channel === 'sms') {
    // Consent-based channels: only send when the recipient explicitly opted in.
    return preference ? 'create' : 'omit';
  }
  // Essential transactional messages always go out in-app + email; only
  // non-essential categories (announcements) honor opt-outs there.
  if (!essential) return preference ? 'create' : 'skip_preference';
  return 'create';
}

export const PREFERENCE_CONSENT_SOURCES = ['settings', 'api', 'default'] as const;

export interface PreferenceEntry {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
  /** Whether the user may change this value (essential in-app/email are locked on). */
  editable: boolean;
}

export function buildPreferenceMatrix(
  overrides: PreferenceMap | null | undefined,
): PreferenceEntry[] {
  const entries: PreferenceEntry[] = [];
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of NOTIFICATION_CHANNELS) {
      entries.push({
        category,
        channel,
        enabled: getEffectivePreference(overrides, category, channel),
        editable: isPreferenceEditable(category, channel),
      });
    }
  }
  return entries;
}
