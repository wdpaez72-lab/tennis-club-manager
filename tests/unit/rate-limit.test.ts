import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  getClientIpFromHeaders,
  peekRateLimit,
  resetRateLimit,
} from '@/modules/auth/rate-limit';

describe('fixed-window rate limiter', () => {
  beforeEach(() => {
    resetRateLimit();
  });

  it('allows hits up to the limit and blocks the rest of the window', () => {
    const start = 1_000_000;
    const options = { limit: 3, windowMs: 60_000, now: start };

    expect(checkRateLimit('login:a', options)).toMatchObject({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterMs: 0,
      resetAt: start + 60_000,
    });
    expect(checkRateLimit('login:a', options)).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit('login:a', options)).toMatchObject({ allowed: true, remaining: 0 });

    const blocked = checkRateLimit('login:a', options);
    expect(blocked).toMatchObject({
      allowed: false,
      remaining: 0,
      retryAfterMs: 60_000,
      resetAt: start + 60_000,
    });
  });

  it('keeps buckets isolated per key', () => {
    const now = 5_000;
    const options = { limit: 1, windowMs: 10_000, now };
    expect(checkRateLimit('account:a@club.test', options).allowed).toBe(true);
    expect(checkRateLimit('account:b@club.test', options).allowed).toBe(true);
    expect(checkRateLimit('account:a@club.test', options).allowed).toBe(false);
    expect(checkRateLimit('account:b@club.test', options).allowed).toBe(false);
  });

  it('opens a fresh window once the reset time is reached', () => {
    const options = { limit: 2, windowMs: 10_000 };
    expect(checkRateLimit('k', { ...options, now: 1_000 }).allowed).toBe(true);
    expect(checkRateLimit('k', { ...options, now: 5_000 }).allowed).toBe(true);
    expect(checkRateLimit('k', { ...options, now: 9_999 }).allowed).toBe(false);

    const afterReset = checkRateLimit('k', { ...options, now: 11_000 });
    expect(afterReset).toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterMs: 0,
      resetAt: 21_000,
    });
  });

  it('reports time remaining until retry for blocked hits mid-window', () => {
    const options = { limit: 1, windowMs: 30_000 };
    checkRateLimit('k', { ...options, now: 0 });
    const blocked = checkRateLimit('k', { ...options, now: 12_500 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(17_500);
  });

  it('peeks without consuming a hit', () => {
    expect(peekRateLimit('k', 100)).toBeNull();
    checkRateLimit('k', { limit: 2, windowMs: 1_000, now: 100 });
    expect(peekRateLimit('k', 200)).toEqual({ count: 1, resetAt: 1_100 });
    expect(peekRateLimit('k', 1_200)).toBeNull();
    expect(checkRateLimit('k', { limit: 2, windowMs: 1_000, now: 300 })).toMatchObject({
      allowed: true,
      remaining: 0,
    });
  });

  it('resets a single bucket or the whole store', () => {
    checkRateLimit('a', { limit: 1, windowMs: 60_000, now: 1 });
    checkRateLimit('b', { limit: 1, windowMs: 60_000, now: 1 });
    resetRateLimit('a');
    expect(checkRateLimit('a', { limit: 1, windowMs: 60_000, now: 2 }).allowed).toBe(true);
    expect(checkRateLimit('b', { limit: 1, windowMs: 60_000, now: 2 }).allowed).toBe(false);
    resetRateLimit();
    expect(checkRateLimit('b', { limit: 1, windowMs: 60_000, now: 3 }).allowed).toBe(true);
  });

  it('sanitizes invalid limits and windows', () => {
    const result = checkRateLimit('k', { limit: 0, windowMs: -5, now: 10 });
    expect(result.limit).toBe(1);
    expect(result.allowed).toBe(true);
    expect(result.resetAt).toBe(11);
    expect(checkRateLimit('k', { limit: 0.5, windowMs: 1.9, now: 10 }).allowed).toBe(false);
  });
});

describe('getClientIpFromHeaders', () => {
  it('uses the first address in x-forwarded-for', () => {
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' });
    expect(getClientIpFromHeaders(headers)).toBe('203.0.113.7');
  });

  it('falls back to x-real-ip and then "unknown"', () => {
    expect(getClientIpFromHeaders(new Headers({ 'x-real-ip': '198.51.100.2' }))).toBe(
      '198.51.100.2',
    );
    expect(getClientIpFromHeaders(new Headers())).toBe('unknown');
    expect(getClientIpFromHeaders(new Headers({ 'x-forwarded-for': '   ' }))).toBe('unknown');
  });
});
