import { describe, expect, it } from 'vitest';
import {
  addDaysInTimeZone,
  endOfDayInTimeZone,
  formatDateInTimeZone,
  formatDateTimeInTimeZone,
  formatLongDateInTimeZone,
  formatTimeInTimeZone,
  getDateKeyInTimeZone,
  getHourInTimeZone,
  isWithinBookingHorizon,
  isValidTimeZone,
  startOfDayInTimeZone,
} from '@/lib/dates';

const BOGOTA = 'America/Bogota';

describe('isValidTimeZone', () => {
  it('recognizes IANA zones and rejects garbage', () => {
    expect(isValidTimeZone('America/Bogota')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('day boundaries in the club timezone (America/Bogota, UTC-5)', () => {
  it('derives the calendar day from the local timezone, not UTC', () => {
    const instant = new Date('2026-01-01T02:30:00.000Z'); // Dec 31, 21:30 in Bogotá
    expect(getDateKeyInTimeZone(instant, BOGOTA)).toBe('2025-12-31');
    expect(getDateKeyInTimeZone(instant, 'UTC')).toBe('2026-01-01');
  });

  it('starts the day at local midnight expressed in UTC', () => {
    const instant = new Date('2026-03-15T18:45:00.000Z');
    expect(startOfDayInTimeZone(instant, BOGOTA).toISOString()).toBe('2026-03-15T05:00:00.000Z');
  });

  it('ends the day at local 23:59:59.999 expressed in UTC', () => {
    const instant = new Date('2026-03-15T18:45:00.000Z');
    expect(endOfDayInTimeZone(instant, BOGOTA).toISOString()).toBe('2026-03-16T04:59:59.999Z');
  });

  it('handles local midnight exactly', () => {
    const localMidnight = new Date('2026-03-15T05:00:00.000Z');
    expect(getDateKeyInTimeZone(localMidnight, BOGOTA)).toBe('2026-03-15');
    expect(startOfDayInTimeZone(localMidnight, BOGOTA).toISOString()).toBe(
      '2026-03-15T05:00:00.000Z',
    );
    expect(endOfDayInTimeZone(localMidnight, BOGOTA).toISOString()).toBe(
      '2026-03-16T04:59:59.999Z',
    );
  });
});

describe('addDaysInTimeZone', () => {
  it('adds calendar days preserving local wall-clock time', () => {
    // 09:00 in Bogotá on Mar 6 → 09:00 on Mar 7.
    const start = new Date('2026-03-06T14:00:00.000Z');
    expect(addDaysInTimeZone(start, 1, BOGOTA).toISOString()).toBe('2026-03-07T14:00:00.000Z');
    expect(addDaysInTimeZone(start, -1, BOGOTA).toISOString()).toBe('2026-03-05T14:00:00.000Z');
    expect(addDaysInTimeZone(start, 0, BOGOTA).toISOString()).toBe(start.toISOString());
  });

  it('keeps wall-clock time across a DST transition (America/New_York)', () => {
    // 2026-03-08: DST starts in the US. 09:00 EST (14:00Z) → 09:00 EDT (13:00Z).
    const beforeDst = new Date('2026-03-07T14:00:00.000Z');
    const after = addDaysInTimeZone(beforeDst, 1, 'America/New_York');
    expect(after.toISOString()).toBe('2026-03-08T13:00:00.000Z');
    expect(getHourInTimeZone(after, 'America/New_York')).toBe(9);
  });

  it('handles month and year rollovers', () => {
    const newYearsEve = new Date('2025-12-31T15:00:00.000Z'); // 10:00 in Bogotá
    const nextDay = addDaysInTimeZone(newYearsEve, 1, BOGOTA);
    expect(getDateKeyInTimeZone(nextDay, BOGOTA)).toBe('2026-01-01');
    expect(nextDay.toISOString()).toBe('2026-01-01T15:00:00.000Z');
  });
});

describe('isWithinBookingHorizon', () => {
  const now = new Date('2026-06-01T15:00:00.000Z'); // 10:00 in Bogotá

  it('allows targets through the end of the horizon day in local time', () => {
    // 14 days later = 2026-06-15; end of that day in Bogotá is 2026-06-16T04:59:59.999Z.
    expect(isWithinBookingHorizon(now, new Date('2026-06-15T20:00:00.000Z'), 14, BOGOTA)).toBe(
      true,
    );
    expect(isWithinBookingHorizon(now, new Date('2026-06-16T04:59:59.999Z'), 14, BOGOTA)).toBe(
      true,
    );
    expect(isWithinBookingHorizon(now, new Date('2026-06-16T05:00:00.000Z'), 14, BOGOTA)).toBe(
      false,
    );
  });

  it('treats a zero-day horizon as "rest of today"', () => {
    expect(isWithinBookingHorizon(now, new Date('2026-06-02T04:59:59.999Z'), 0, BOGOTA)).toBe(true);
    expect(isWithinBookingHorizon(now, new Date('2026-06-02T05:00:00.000Z'), 0, BOGOTA)).toBe(
      false,
    );
  });
});

describe('display formatting', () => {
  const instant = new Date('2026-07-20T15:05:00.000Z'); // 10:05 in Bogotá

  it('formats date, time and date-time in the club timezone', () => {
    expect(formatDateInTimeZone(instant, BOGOTA, 'es-CO')).toBe('20/07/2026');
    expect(formatTimeInTimeZone(instant, BOGOTA, 'es-CO')).toMatch(/^10:05/);
    expect(formatDateTimeInTimeZone(instant, BOGOTA, 'es-CO')).toMatch(/^20\/07\/2026,? 10:05/);
  });

  it('formats a long Spanish date with the correct weekday', () => {
    // 2026-07-20 is a Monday.
    const long = formatLongDateInTimeZone(instant, BOGOTA, 'es-CO');
    expect(long.toLowerCase()).toContain('lunes');
    expect(long).toContain('20');
    expect(long).toContain('julio');
    expect(long).toContain('2026');
  });

  it('extracts the local hour and wraps midnight to 0', () => {
    expect(getHourInTimeZone(instant, BOGOTA)).toBe(10);
    expect(getHourInTimeZone(new Date('2026-07-20T05:30:00.000Z'), BOGOTA)).toBe(0);
    expect(getHourInTimeZone(new Date('2026-07-21T04:59:00.000Z'), BOGOTA)).toBe(23);
  });

  it('rejects invalid dates', () => {
    const invalid = new Date('not-a-date');
    expect(() => getDateKeyInTimeZone(invalid, BOGOTA)).toThrow(RangeError);
    expect(() => startOfDayInTimeZone(invalid, BOGOTA)).toThrow(RangeError);
    expect(() => formatDateInTimeZone(invalid, BOGOTA, 'es-CO')).toThrow(RangeError);
  });
});
