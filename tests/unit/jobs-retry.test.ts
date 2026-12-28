import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BASE_RETRY_DELAY_MS,
  DEFAULT_MAX_RETRY_DELAY_MS,
  computeRetryDelayMs,
} from '@/modules/jobs/retry';

describe('computeRetryDelayMs', () => {
  it('uses the documented defaults', () => {
    expect(DEFAULT_BASE_RETRY_DELAY_MS).toBe(30_000);
    expect(DEFAULT_MAX_RETRY_DELAY_MS).toBe(60 * 60 * 1000);
    expect(computeRetryDelayMs(1)).toBe(30_000);
    expect(computeRetryDelayMs(2)).toBe(60_000);
    expect(computeRetryDelayMs(3)).toBe(120_000);
  });

  it('doubles the delay per attempt with a custom base', () => {
    const options = { baseDelayMs: 1_000, maxDelayMs: 10_000 };
    expect(computeRetryDelayMs(1, options)).toBe(1_000);
    expect(computeRetryDelayMs(2, options)).toBe(2_000);
    expect(computeRetryDelayMs(3, options)).toBe(4_000);
    expect(computeRetryDelayMs(4, options)).toBe(8_000);
    expect(computeRetryDelayMs(5, options)).toBe(10_000);
    expect(computeRetryDelayMs(20, options)).toBe(10_000);
  });

  it('caps at the default max delay', () => {
    expect(computeRetryDelayMs(20)).toBe(DEFAULT_MAX_RETRY_DELAY_MS);
    expect(computeRetryDelayMs(100)).toBe(DEFAULT_MAX_RETRY_DELAY_MS);
  });

  it('normalizes invalid attempts and option values', () => {
    expect(computeRetryDelayMs(0, { baseDelayMs: 500 })).toBe(500);
    expect(computeRetryDelayMs(-3, { baseDelayMs: 500 })).toBe(500);
    expect(computeRetryDelayMs(2.9, { baseDelayMs: 500 })).toBe(1_000);
    expect(computeRetryDelayMs(2, { baseDelayMs: -100 })).toBe(0);
    expect(computeRetryDelayMs(2, { baseDelayMs: 1_000, maxDelayMs: 500 })).toBe(1_000);
  });
});
