import { describe, expect, it } from 'vitest';
import {
  applyPercentage,
  formatMoney,
  fromMinorUnits,
  getCurrencyFractionDigits,
  sumMinor,
  toMinorUnits,
} from '@/lib/money';

describe('currency fraction digits', () => {
  it('uses fixed ISO-style fraction digits independent of ICU display defaults', () => {
    // COP is stored in centavos even though newer CLDR data displays it with 0 decimals.
    expect(getCurrencyFractionDigits('COP')).toBe(2);
    expect(getCurrencyFractionDigits('cop')).toBe(2);
    expect(getCurrencyFractionDigits('USD')).toBe(2);
    expect(getCurrencyFractionDigits('usd')).toBe(2);
    expect(getCurrencyFractionDigits('JPY')).toBe(0);
    expect(getCurrencyFractionDigits('CLP')).toBe(0);
    expect(getCurrencyFractionDigits('KRW')).toBe(0);
    expect(getCurrencyFractionDigits('XOF')).toBe(0);
  });
});

describe('toMinorUnits / fromMinorUnits', () => {
  it('round-trips amounts without floating point drift', () => {
    expect(toMinorUnits(150000, 'COP')).toBe(15_000_000);
    expect(fromMinorUnits(15_000_000, 'COP')).toBe(150000);
    expect(toMinorUnits(19.99, 'USD')).toBe(1999);
    expect(fromMinorUnits(1999, 'USD')).toBe(19.99);
  });

  it('rounds to the nearest minor unit', () => {
    expect(toMinorUnits(10.005, 'USD')).toBe(1001);
    expect(toMinorUnits(0.1 + 0.2, 'USD')).toBe(30);
    expect(toMinorUnits(1234.5, 'JPY')).toBe(1235);
  });

  it('rejects invalid input', () => {
    expect(() => toMinorUnits(Number.NaN, 'COP')).toThrow(RangeError);
    expect(() => toMinorUnits(Number.POSITIVE_INFINITY, 'COP')).toThrow(RangeError);
    expect(() => fromMinorUnits(10.5, 'COP')).toThrow(RangeError);
    expect(() => fromMinorUnits(Number.MAX_SAFE_INTEGER + 2, 'COP')).toThrow(RangeError);
  });
});

describe('formatMoney', () => {
  it('formats integer minor units using the club locale and currency', () => {
    const formatted = formatMoney(15_000_000, { locale: 'es-CO', currency: 'COP' });
    expect(formatted).toContain('150.000');
    expect(formatted).toContain('$');

    const usd = formatMoney(123_456, { locale: 'en-US', currency: 'usd' });
    expect(usd).toBe('$1,234.56');
  });

  it('rejects non-integer minor units', () => {
    expect(() => formatMoney(12.5, { locale: 'es-CO', currency: 'COP' })).toThrow(RangeError);
  });
});

describe('sumMinor', () => {
  it('sums integer minor units', () => {
    expect(sumMinor([100, 250, 3])).toBe(353);
    expect(sumMinor([])).toBe(0);
    expect(sumMinor([-500, 200])).toBe(-300);
  });

  it('rejects non-integer values', () => {
    expect(() => sumMinor([100, 1.2])).toThrow(RangeError);
  });
});

describe('applyPercentage', () => {
  it('applies percentages with half-up style rounding to the nearest minor unit', () => {
    expect(applyPercentage(10_000, 15)).toBe(1500);
    expect(applyPercentage(1999, 10)).toBe(200);
    expect(applyPercentage(333, 50)).toBe(167); // 166.5 rounds up
    expect(applyPercentage(15_000_000, 0)).toBe(0);
    expect(applyPercentage(10_000, 100)).toBe(10_000);
    expect(applyPercentage(10_000, -10)).toBe(-1000);
  });

  it('rejects invalid inputs', () => {
    expect(() => applyPercentage(10.5, 10)).toThrow(RangeError);
    expect(() => applyPercentage(1000, Number.NaN)).toThrow(RangeError);
  });
});
