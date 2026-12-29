import {
  checkRateLimit,
  getClientIpFromHeaders,
  type RateLimitResult,
} from '@/modules/auth/rate-limit';

/**
 * Request-level security helpers shared by API route handlers:
 * - CSRF protection for cookie-authenticated mutations (browsers always send
 *   `Origin` and/or `Sec-Fetch-Site`; Bearer-token API clients are exempt);
 * - per-IP, per-API-section fixed-window rate limiting.
 */
export const API_RATE_LIMIT_MAX = 600;
export const API_RATE_LIMIT_WINDOW_MS = 60_000;

/** First path segment after `/api/v1/` (e.g. `invoices`), used as the rate-limit bucket. */
export function apiRateLimitScope(pathname: string): string {
  const segments = pathname.split('/').filter(Boolean);
  if (segments[0] !== 'api') return segments[0] ?? 'root';
  if (segments[1] === 'v1') return segments[2] ?? 'root';
  return segments[1] ?? 'root';
}

export function checkApiRateLimit(input: {
  pathname: string;
  headers: Headers;
  limit?: number;
  windowMs?: number;
}): RateLimitResult & { key: string } {
  const ip = getClientIpFromHeaders(input.headers);
  const key = `api:${ip}:${apiRateLimitScope(input.pathname)}`;
  const result = checkRateLimit(key, {
    limit: input.limit ?? API_RATE_LIMIT_MAX,
    windowMs: input.windowMs ?? API_RATE_LIMIT_WINDOW_MS,
  });
  return { ...result, key };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Reject cross-site cookie-authenticated mutations. Rules:
 * - safe methods and requests carrying an `Authorization` header (Bearer API
 *   clients, not a browser cookie vector) are always allowed;
 * - `Sec-Fetch-Site: cross-site` is rejected;
 * - if `Origin` is present it must match the request origin or the configured
 *   application URL (`APP_URL`/`BETTER_AUTH_URL`); requests without `Origin`
 *   (curl, server-to-server, tests) are allowed because no browser cookie
 *   ambient authority applies outside browsers.
 */
export function isSameOriginMutation(input: {
  method: string;
  headers: Headers;
  url: string;
  appUrl?: string | null;
}): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return true;
  if (input.headers.get('authorization')) return true;
  if (input.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = input.headers.get('origin');
  if (!origin) return true;
  const originValue = originOf(origin);
  if (!originValue) return false;
  const allowed = new Set<string>();
  const requestOrigin = originOf(input.url);
  if (requestOrigin) allowed.add(requestOrigin);
  const appUrl = input.appUrl ?? process.env.APP_URL ?? process.env.BETTER_AUTH_URL;
  if (appUrl) {
    const appOrigin = originOf(appUrl);
    if (appOrigin) allowed.add(appOrigin);
  }
  return allowed.has(originValue);
}
