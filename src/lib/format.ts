/** Small presentation-only formatting helpers (locale-aware). */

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
