import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ValidationError } from '@/lib/errors';
import { assertSafeStorageKey } from './keys';
import type { SignedUrlOptions, StorageAdapter } from './types';

function localSignature(secret: string, key: string, expires: number): string {
  return createHmac('sha256', secret).update(`${key}\n${expires}`).digest('hex');
}

export interface VerifyLocalSignatureInput {
  secret: string;
  key: string;
  expires: number;
  signature: string;
  nowMs?: number;
}

/** Verify an HMAC signature and expiry for a local signed download URL. */
export function verifyLocalSignature(input: VerifyLocalSignatureInput): boolean {
  if (!Number.isInteger(input.expires)) return false;
  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (input.expires < nowSeconds) return false;

  const expected = Buffer.from(localSignature(input.secret, input.key, input.expires), 'utf8');
  const provided = Buffer.from(input.signature, 'utf8');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export interface LocalStorageOptions {
  baseDir: string;
  signingSecret: string;
  /** Public route that streams files, e.g. `/api/storage`. */
  publicBasePath?: string;
}

/**
 * Dev/test storage adapter backed by the local filesystem. Signed URLs point
 * to `/api/storage/<key>?expires=...&signature=...`; the route verifies the
 * HMAC before streaming the file.
 */
export class LocalStorageAdapter implements StorageAdapter {
  private readonly baseDir: string;
  private readonly signingSecret: string;
  private readonly publicBasePath: string;

  constructor(options: LocalStorageOptions) {
    this.baseDir = path.resolve(options.baseDir);
    this.signingSecret = options.signingSecret;
    this.publicBasePath = (options.publicBasePath ?? '/api/storage').replace(/\/$/, '');
  }

  private resolvePath(key: string): string {
    assertSafeStorageKey(key);
    const target = path.resolve(this.baseDir, key);
    if (!target.startsWith(`${this.baseDir}${path.sep}`)) {
      throw new ValidationError('La clave de almacenamiento no es válida.', [
        { path: 'key', message: 'La clave de almacenamiento no es válida.' },
      ]);
    }
    return target;
  }

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    // Content type is stored in attachment metadata, not on the local filesystem.
    void contentType;
    const target = this.resolvePath(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolvePath(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolvePath(key), { force: true });
  }

  async getSignedUrl(key: string, options: SignedUrlOptions = {}): Promise<string> {
    assertSafeStorageKey(key);
    const expiresInSeconds = Math.max(1, Math.trunc(options.expiresInSeconds ?? 900));
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const signature = localSignature(this.signingSecret, key, expires);
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    return `${this.publicBasePath}/${encodedKey}?expires=${expires}&signature=${signature}`;
  }
}
