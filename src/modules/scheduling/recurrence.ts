import { zonedDateTimeToUtc } from '@/lib/dates';
import { addDaysToDateOnly, daysBetween } from '@/modules/memberships/schedule';

/** Pure scheduling helpers: recurrence expansion, horizon/cancellation rules, pricing and overlaps. */

export const MAX_GENERATED_SESSIONS = 366;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeHHMM(value: string): boolean {
  return TIME_PATTERN.test(value);
}

/** Weekday (0 = Sunday … 6 = Saturday) of a calendar date `YYYY-MM-DD`. */
export function weekdayOfDate(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();
}

/** Inclusive list of calendar dates between `start` and `end` (capped). */
export function datesInRange(
  start: string,
  end: string,
  maxDays = MAX_GENERATED_SESSIONS,
): string[] {
  const dates: string[] = [];
  let current = start;
  while (current <= end && dates.length < maxDays) {
    dates.push(current);
    current = addDaysToDateOnly(current, 1);
  }
  return dates;
}

export interface OccurrenceSchedule {
  kind: string;
  startDate: string;
  endDate: string | null;
  recurrenceWeekday: number | null;
  startTime: string | null;
  endTime: string | null;
  timeZone: string;
}

export interface SessionOccurrence {
  startsAt: Date;
  endsAt: Date;
}

/**
 * Expand a program's calendar rule into concrete session occurrences:
 * - `group_class`: weekly on `recurrenceWeekday` (defaults to the weekday of
 *   `startDate`) between `startDate` and `endDate`, inclusive.
 * - `clinic`, `camp`, `event`: one session per day from `startDate` to `endDate`.
 * - `private_lesson`, `facility_reservation`: templates only (no sessions).
 */
export function buildSessionOccurrences(schedule: OccurrenceSchedule): SessionOccurrence[] {
  const { kind, startDate, endDate, startTime, endTime, timeZone } = schedule;
  if (!startTime || !endTime || !isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    return [];
  }
  if (endTime <= startTime) return [];
  const effectiveEnd = endDate ?? startDate;
  if (effectiveEnd < startDate) return [];

  const occurrences: SessionOccurrence[] = [];
  if (kind === 'group_class') {
    if (!endDate) return [];
    const weekday = schedule.recurrenceWeekday ?? weekdayOfDate(startDate);
    for (const date of datesInRange(startDate, effectiveEnd)) {
      if (weekdayOfDate(date) !== weekday) continue;
      occurrences.push({
        startsAt: zonedDateTimeToUtc(date, startTime, timeZone),
        endsAt: zonedDateTimeToUtc(date, endTime, timeZone),
      });
    }
    return occurrences;
  }
  if (kind === 'clinic' || kind === 'camp' || kind === 'event') {
    for (const date of datesInRange(startDate, effectiveEnd)) {
      occurrences.push({
        startsAt: zonedDateTimeToUtc(date, startTime, timeZone),
        endsAt: zonedDateTimeToUtc(date, endTime, timeZone),
      });
    }
    return occurrences;
  }
  return [];
}

/** Half-open interval overlap: `[aStart, aEnd)` intersects `[bStart, bEnd)`. */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** Whether a calendar date is today or within `horizonDays` in the future. */
export function isWithinHorizon(dateKey: string, todayKey: string, horizonDays: number): boolean {
  const diff = daysBetween(todayKey, dateKey);
  return diff >= 0 && diff <= Math.max(0, horizonDays);
}

/** True when the cancellation happens less than `windowHours` before the start. */
export function isLateCancellation(startsAt: Date, now: Date, windowHours: number): boolean {
  return now.getTime() > startsAt.getTime() - Math.max(0, windowHours) * 3_600_000;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

/** Price for a booking: private lessons use the program price; courts use the hourly fee. */
export function computeBookingPrice(input: {
  kind: 'private_lesson' | 'facility_reservation';
  programPriceCents: number | null;
  hourlyFeeCents: number;
  durationMinutes: number;
}): number {
  if (input.kind === 'private_lesson') {
    return Math.max(0, Math.trunc(input.programPriceCents ?? 0));
  }
  return Math.max(0, Math.round((input.hourlyFeeCents * input.durationMinutes) / 60));
}
