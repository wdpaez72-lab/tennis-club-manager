import { describe, expect, it } from 'vitest';
import { assertSafeStorageKey } from '@/modules/storage/keys';

describe('storage key validation', () => {
  it('rejects empty or long keys and accepts safe nested keys', () => {
    expect(() => assertSafeStorageKey('')).toThrow();
    expect(() => assertSafeStorageKey('a'.repeat(513))).toThrow();
    expect(() => assertSafeStorageKey('orgs/abc/2026/9f1c-photo.png')).not.toThrow();
  });
});
