/**
 * Lightweight fixed-window rate limiter for auth actions and sensitive
 * endpoints. In-memory and per-instance: adequate for v1's single web
 * instance and local development. If the app scales horizontally, swap the
 * Map store for a shared (Postgres/Redis) implementation behind the same
 * `checkRateLimit` signature. (Better Auth's built-in limiter protects the
 * `/api/auth/*` endpoints in production.)
 */
export interface RateLimitOptions {
  /** Maximum number of hits allowed inside the window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Injectable clock for tests. */
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Epoch milliseconds when the current window resets. */
  resetAt: number;
  /** Milliseconds until a retry is allowed (0 when allowed). */
  retryAfterMs: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_TRACKED_KEYS = 10_000;

function pruneExpired(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/** Count one hit for `key` and report whether it is allowed. */
export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = options.now ?? Date.now();
  const limit = Math.max(1, Math.floor(options.limit));
  const windowMs = Math.max(1, Math.floor(options.windowMs));

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_TRACKED_KEYS) pruneExpired(now);
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const allowed = bucket.count <= limit;
  return {
    allowed,
    limit,
    remaining: Math.max(0, limit - bucket.count),
    resetAt: bucket.resetAt,
    retryAfterMs: allowed ? 0 : Math.max(0, bucket.resetAt - now),
  };
}

/** Read-only inspection of a bucket without consuming a hit (useful for tests/admin). */
export function peekRateLimit(
  key: string,
  now = Date.now(),
): { count: number; resetAt: number } | null {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) return null;
  return { count: bucket.count, resetAt: bucket.resetAt };
}

/** Reset one bucket or the whole store (tests, account recovery flows). */
export function resetRateLimit(key?: string): void {
  if (key === undefined) buckets.clear();
  else buckets.delete(key);
}

/** Best-effort client IP from proxy headers; falls back to "unknown". */
export function getClientIpFromHeaders(requestHeaders: Headers): string {
  const forwarded = requestHeaders.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return requestHeaders.get('x-real-ip')?.trim() || 'unknown';
}
