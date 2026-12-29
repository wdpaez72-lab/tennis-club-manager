import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeStorageKey } from '@/modules/storage/keys';
import { LocalStorageAdapter, verifyLocalSignature } from '@/modules/storage/local';

const SECRET = 'unit-test-signing-secret';

let baseDir: string;
let adapter: LocalStorageAdapter;

beforeAll(async () => {
  baseDir = await mkdtemp(path.join(os.tmpdir(), 'tennis-storage-test-'));
  adapter = new LocalStorageAdapter({ baseDir, signingSecret: SECRET });
});

afterAll(async () => {
  await rm(baseDir, { recursive: true, force: true });
});

function parseSignedUrl(url: string): { key: string; expires: number; signature: string } {
  const parsed = new URL(url, 'http://localhost');
  const key = parsed.pathname
    .replace(/^\/api\/storage\//, '')
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/');
  return {
    key,
    expires: Number(parsed.searchParams.get('expires')),
    signature: parsed.searchParams.get('signature') ?? '',
  };
}

describe('storage keys', () => {
  it('accepts nested tenant keys and rejects traversal or odd characters', () => {
    expect(() => assertSafeStorageKey('orgs/abc/2026/file-name_1.jpg')).not.toThrow();
    expect(() => assertSafeStorageKey('')).toThrow();
    expect(() => assertSafeStorageKey('../etc/passwd')).toThrow();
    expect(() => assertSafeStorageKey('orgs/../secret')).toThrow();
    expect(() => assertSafeStorageKey('/absolute/path')).toThrow();
    expect(() => assertSafeStorageKey('orgs//double')).toThrow();
    expect(() => assertSafeStorageKey('orgs/a b.jpg')).toThrow();
    expect(() => assertSafeStorageKey('orgs/a\\b.jpg')).toThrow();
    expect(() => assertSafeStorageKey('orgs/%2e%2e/x')).toThrow();
  });
});

describe('LocalStorageAdapter', () => {
  it('puts, reads and deletes binary objects under the base directory', async () => {
    const key = 'orgs/org-1/2026/photo.jpg';
    const bytes = new Uint8Array([1, 2, 3, 4, 250]);
    await adapter.put(key, bytes, 'image/jpeg');
    expect(new Uint8Array(await adapter.get(key))).toEqual(bytes);

    await adapter.delete(key);
    await expect(adapter.get(key)).rejects.toMatchObject({ code: 'ENOENT' });
    // Deleting a missing object is idempotent.
    await expect(adapter.delete(key)).resolves.toBeUndefined();
  });

  it('rejects path traversal on put, get, delete and signed URLs', async () => {
    await expect(adapter.put('../escape.txt', new Uint8Array([1]), 'text/plain')).rejects.toThrow();
    await expect(adapter.get('../../etc/hosts')).rejects.toThrow();
    await expect(adapter.delete('a/../../b')).rejects.toThrow();
    await expect(adapter.getSignedUrl('../escape.txt')).rejects.toThrow();
  });

  it('creates signed URLs that verify until they expire and fail on tampering', async () => {
    const key = 'orgs/org-1/2026/foto_nino.jpg';
    const url = await adapter.getSignedUrl(key, { expiresInSeconds: 60 });
    expect(url.startsWith('/api/storage/orgs/org-1/2026/')).toBe(true);
    expect(url).toContain('?expires=');
    expect(url).toContain('&signature=');

    const { key: parsedKey, expires, signature } = parseSignedUrl(url);
    expect(parsedKey).toBe(key);
    const nowMs = Date.now();
    expect(
      verifyLocalSignature({ secret: SECRET, key: parsedKey, expires, signature, nowMs }),
    ).toBe(true);
    // Valid for 60 seconds, then rejected.
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsedKey,
        expires,
        signature,
        nowMs: expires * 1000,
      }),
    ).toBe(true);
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsedKey,
        expires,
        signature,
        nowMs: (expires + 1) * 1000,
      }),
    ).toBe(false);

    // Tampered key, expiry, signature or secret are all rejected.
    expect(
      verifyLocalSignature({ secret: SECRET, key: `${parsedKey}x`, expires, signature, nowMs }),
    ).toBe(false);
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsedKey,
        expires: expires + 1,
        signature,
        nowMs,
      }),
    ).toBe(false);
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsedKey,
        expires,
        signature: `${signature}0`,
        nowMs,
      }),
    ).toBe(false);
    expect(
      verifyLocalSignature({ secret: 'other-secret', key: parsedKey, expires, signature, nowMs }),
    ).toBe(false);
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsedKey,
        expires: Number.NaN,
        signature,
        nowMs,
      }),
    ).toBe(false);
  });

  it('keeps the signed key identical to the URL path segments', async () => {
    // Characters outside the safe key alphabet (spaces, plus, parentheses) are rejected.
    await expect(adapter.getSignedUrl('orgs/org 1/2026/a+b(c).jpg')).rejects.toThrow();
    const safeKey = 'orgs/org-1/2026/a_b-c.d.jpg';
    const url = await adapter.getSignedUrl(safeKey, { expiresInSeconds: 30 });
    const parsed = parseSignedUrl(url);
    expect(parsed.key).toBe(safeKey);
    expect(
      verifyLocalSignature({
        secret: SECRET,
        key: parsed.key,
        expires: parsed.expires,
        signature: parsed.signature,
      }),
    ).toBe(true);
  });
});
