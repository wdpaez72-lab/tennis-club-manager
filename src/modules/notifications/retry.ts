/**
 * Backoff schedule for notification deliveries after a transient provider
 * error. `failedAttempt` is the number of attempts already made (1 = first
 * failure). Delays grow 1m → 5m → 15m → 60m and then stay at 60m; the delivery
 * stops retrying once it reaches its `maxAttempts` (status `dead`).
 */
export const DELIVERY_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;

export function deliveryRetryDelayMs(failedAttempt: number): number {
  const index = Math.min(
    Math.max(0, Math.trunc(failedAttempt) - 1),
    DELIVERY_RETRY_DELAYS_MS.length - 1,
  );
  return DELIVERY_RETRY_DELAYS_MS[index]!;
}

/** Timestamp of the next retry for a delivery that just failed `failedAttempt` times. */
export function nextDeliveryAttemptAt(now: Date, failedAttempt: number): Date {
  return new Date(now.getTime() + deliveryRetryDelayMs(failedAttempt));
}
