import { describe, expect, it } from 'vitest';
import { getInitials, truncate } from '@/lib/format';

describe('getInitials', () => {
  it('uses the first letter of the first two words', () => {
    expect(getInitials('Ana María Pérez')).toBe('AM');
    expect(getInitials('Ana Pérez')).toBe('AP');
    expect(getInitials('juan carlos')).toBe('JC');
    expect(getInitials('  Lucía   Gómez  ')).toBe('LG');
  });

  it('collapses extra tokens and respects maxLength', () => {
    expect(getInitials('María')).toBe('M');
    expect(getInitials('María de los Ángeles', 3)).toBe('MDL');
  });

  it('falls back to "?" for empty names', () => {
    expect(getInitials('')).toBe('?');
    expect(getInitials('   ')).toBe('?');
  });
});

describe('truncate', () => {
  it('returns short text untouched', () => {
    expect(truncate('Tenis', 10)).toBe('Tenis');
    expect(truncate('Tenis', 5)).toBe('Tenis');
  });

  it('truncates long text with an ellipsis', () => {
    expect(truncate('Club de Tenis La Sabana', 12)).toBe('Club de Ten…');
    expect(truncate('abc', 1)).toBe('…');
    expect(truncate('abc', 0)).toBe('');
    expect(truncate('abc', -4)).toBe('');
  });
});
