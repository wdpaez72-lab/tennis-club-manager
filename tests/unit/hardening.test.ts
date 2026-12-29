import { afterEach, describe, expect, it } from 'vitest';
import { detectAttachmentType, matchesDeclaredAttachmentType } from '@/lib/file-signatures';
import {
  API_RATE_LIMIT_MAX,
  apiRateLimitScope,
  checkApiRateLimit,
  isSameOriginMutation,
} from '@/lib/security';
import { resetRateLimit } from '@/modules/auth/rate-limit';

function headers(init: Record<string, string> = {}): Headers {
  return new Headers(init);
}

describe('CSRF same-origin mutation guard', () => {
  const base = {
    url: 'https://club.example/api/v1/notifications/read-all',
    appUrl: 'https://club.example',
  };

  it('allows safe methods regardless of origin', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(
        isSameOriginMutation({
          method,
          headers: headers({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }),
          ...base,
        }),
      ).toBe(true);
    }
  });

  it('allows Bearer-token requests (non-cookie API clients)', () => {
    expect(
      isSameOriginMutation({
        method: 'POST',
        headers: headers({ authorization: 'Bearer token', origin: 'https://other.example' }),
        ...base,
      }),
    ).toBe(true);
  });

  it('rejects cross-site fetch metadata and mismatched origins for cookie auth', () => {
    expect(
      isSameOriginMutation({
        method: 'POST',
        headers: headers({ 'sec-fetch-site': 'cross-site' }),
        ...base,
      }),
    ).toBe(false);
    expect(
      isSameOriginMutation({
        method: 'POST',
        headers: headers({ origin: 'https://evil.example' }),
        ...base,
      }),
    ).toBe(false);
    expect(
      isSameOriginMutation({
        method: 'DELETE',
        headers: headers({ origin: 'null' }),
        ...base,
      }),
    ).toBe(false);
  });

  it('allows same-origin browsers, the configured APP_URL and non-browser clients', () => {
    expect(
      isSameOriginMutation({
        method: 'POST',
        headers: headers({ origin: 'https://club.example', 'sec-fetch-site': 'same-origin' }),
        ...base,
      }),
    ).toBe(true);
    // Behind a proxy the internal request URL may differ from the public APP_URL.
    expect(
      isSameOriginMutation({
        method: 'PATCH',
        url: 'http://internal:3000/api/v1/members/1',
        headers: headers({ origin: 'https://club.example' }),
        appUrl: 'https://club.example',
      }),
    ).toBe(true);
    // curl / server-to-server (no Origin, no cross-site fetch metadata) is allowed
    // because browsers always attach Origin on cross-site mutations.
    expect(isSameOriginMutation({ method: 'POST', headers: headers(), ...base })).toBe(true);
    expect(
      isSameOriginMutation({
        method: 'POST',
        headers: headers({ 'sec-fetch-site': 'same-origin' }),
        ...base,
      }),
    ).toBe(true);
  });
});

describe('API rate limiting helpers', () => {
  afterEach(() => {
    resetRateLimit();
  });

  it('derives a bucket scope from the API path', () => {
    expect(apiRateLimitScope('/api/v1/invoices')).toBe('invoices');
    expect(apiRateLimitScope('/api/v1/invoices/123/payments')).toBe('invoices');
    expect(apiRateLimitScope('/api/v1')).toBe('root');
    expect(apiRateLimitScope('/api/health')).toBe('health');
    expect(apiRateLimitScope('/api/wompi/webhook')).toBe('wompi');
  });

  it('tracks each IP + scope independently and reports remaining quota/reset', () => {
    const first = checkApiRateLimit({
      pathname: '/api/v1/invoices',
      headers: headers({ 'x-forwarded-for': '203.0.113.10, 10.0.0.1' }),
      limit: 2,
      windowMs: 60_000,
    });
    expect(first).toMatchObject({ allowed: true, limit: 2, remaining: 1 });
    expect(first.key).toBe('api:203.0.113.10:invoices');
    const second = checkApiRateLimit({
      pathname: '/api/v1/invoices/42',
      headers: headers({ 'x-forwarded-for': '203.0.113.10' }),
      limit: 2,
      windowMs: 60_000,
    });
    expect(second).toMatchObject({ allowed: true, remaining: 0 });
    const third = checkApiRateLimit({
      pathname: '/api/v1/invoices',
      headers: headers({ 'x-forwarded-for': '203.0.113.10' }),
      limit: 2,
      windowMs: 60_000,
    });
    expect(third.allowed).toBe(false);
    expect(third.retryAfterMs).toBeGreaterThan(0);
    // Other scopes / IPs are unaffected.
    expect(
      checkApiRateLimit({
        pathname: '/api/v1/payments',
        headers: headers({ 'x-forwarded-for': '203.0.113.10' }),
        limit: 2,
      }).allowed,
    ).toBe(true);
    expect(
      checkApiRateLimit({
        pathname: '/api/v1/invoices',
        headers: headers({ 'x-forwarded-for': '203.0.113.11' }),
        limit: 2,
      }).allowed,
    ).toBe(true);
    // Defaults are protective but generous for the UI.
    expect(API_RATE_LIMIT_MAX).toBeGreaterThanOrEqual(300);
  });
});

describe('attachment magic-byte signatures', () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const webp = Uint8Array.from([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
  ]);
  const pdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n');

  it('detects the supported formats from their first bytes', () => {
    expect(detectAttachmentType(png)).toBe('image/png');
    expect(detectAttachmentType(jpeg)).toBe('image/jpeg');
    expect(detectAttachmentType(webp)).toBe('image/webp');
    expect(detectAttachmentType(pdf)).toBe('application/pdf');
  });

  it('rejects unknown or polyglot/truncated content and MIME spoofing', () => {
    expect(
      detectAttachmentType(new TextEncoder().encode('<html><script>alert(1)</script>')),
    ).toBeNull();
    expect(detectAttachmentType(new TextEncoder().encode('GIF89a......'))).toBeNull();
    expect(detectAttachmentType(new TextEncoder().encode('RIFF....WAVE'))).toBeNull();
    expect(detectAttachmentType(png.slice(0, 4))).toBeNull();
    expect(detectAttachmentType(new Uint8Array())).toBeNull();
    // A PNG file declared as JPEG/PDF/HTML is rejected.
    expect(matchesDeclaredAttachmentType('image/png', png)).toBe(true);
    expect(matchesDeclaredAttachmentType('image/jpeg', png)).toBe(false);
    expect(matchesDeclaredAttachmentType('application/pdf', png)).toBe(false);
    expect(matchesDeclaredAttachmentType('image/png', pdf)).toBe(false);
    // A shell script renamed to .pdf is rejected.
    expect(
      matchesDeclaredAttachmentType(
        'application/pdf',
        new TextEncoder().encode('#!/bin/sh\nrm -rf /'),
      ),
    ).toBe(false);
  });
});
