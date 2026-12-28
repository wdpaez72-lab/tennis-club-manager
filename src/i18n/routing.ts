import { defineRouting } from 'next-intl/routing';

/**
 * Supported UI locales. v1 ships Spanish (Colombia) only; adding a language
 * means adding a `messages/<locale>.json` catalog and listing it here.
 * `as-needed` keeps default-locale URLs unprefixed (`/dashboard`, `/login`).
 */
export const LOCALES = ['es-CO'] as const;
export type AppLocale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = 'es-CO';

export const routing = defineRouting({
  locales: [...LOCALES],
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: 'as-needed',
});
