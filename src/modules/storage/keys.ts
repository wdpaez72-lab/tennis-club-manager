import { ValidationError } from '@/lib/errors';

const SAFE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/**
 * Validate an object key before it reaches any storage backend. Keys are
 * generated server-side and look like `orgs/<uuid>/2026-01-31/<uuid>-foto.png`;
 * rejecting `..`, empty segments and odd characters prevents path traversal.
 */
export function assertSafeStorageKey(key: string): void {
  if (
    key.length === 0 ||
    key.length > 512 ||
    !SAFE_KEY_PATTERN.test(key) ||
    key.includes('..') ||
    key.includes('//') ||
    key.endsWith('/')
  ) {
    throw new ValidationError('La clave de almacenamiento no es válida.', [
      { path: 'key', message: 'La clave de almacenamiento no es válida.' },
    ]);
  }
}
