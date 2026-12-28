export const DEFAULT_BASE_RETRY_DELAY_MS = 30_000;
export const DEFAULT_MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

/**
 * Exponential backoff for failed jobs: attempt 1 waits `baseDelayMs`,
 * attempt 2 waits 2×, attempt 3 waits 4×, capped at `maxDelayMs`.
 */
export function computeRetryDelayMs(
  attempts: number,
  options?: { baseDelayMs?: number; maxDelayMs?: number },
): number {
  const safeAttempts = Math.max(1, Math.floor(attempts));
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options?.maxDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS);
  return Math.min(maxDelayMs, baseDelayMs * 2 ** (safeAttempts - 1));
}
