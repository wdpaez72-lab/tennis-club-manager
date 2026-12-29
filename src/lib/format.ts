/** Small presentation-only formatting helpers (locale-aware). */

/**
 * Format a calendar-only date string (`YYYY-MM-DD`) for display without any
 * timezone shift (birth dates, joined dates).
 */
export function formatDateOnly(date: string, locale: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** Initials for avatars: "Ana María" → "AM", "Ana Pérez" → "AP". */
export function getInitials(name: string, maxLength = 2): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const initials = parts
    .slice(0, maxLength)
    .map((part) => part[0]!.toLocaleUpperCase())
    .join('');
  return initials || '?';
}

export function truncate(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

/** Locale-aware number formatting with optional digit limits. */
export function formatNumber(
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}
