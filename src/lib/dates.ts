import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';

/**
 * Date/time helpers. Timestamps are stored in UTC (`timestamptz`); every
 * display and day-boundary calculation uses the organization's timezone
 * (America/Bogota in v1) and locale instead of server-local time.
 */

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function assertValidDate(date: Date, label = 'date'): void {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`${label} es una fecha inválida.`);
  }
}

/** Calendar day key (`yyyy-MM-dd`) of an instant in the given timezone. */
export function getDateKeyInTimeZone(date: Date, timeZone: string): string {
  assertValidDate(date);
  return formatInTimeZone(date, timeZone, 'yyyy-MM-dd');
}

/** First instant (UTC) of the calendar day containing `date` in `timeZone`. */
export function startOfDayInTimeZone(date: Date, timeZone: string): Date {
  assertValidDate(date);
  const zoned = toZonedTime(date, timeZone);
  const wallMidnight = new Date(zoned.getFullYear(), zoned.getMonth(), zoned.getDate(), 0, 0, 0, 0);
  return fromZonedTime(wallMidnight, timeZone);
}

/** Last instant (UTC) of the calendar day containing `date` in `timeZone`. */
export function endOfDayInTimeZone(date: Date, timeZone: string): Date {
  assertValidDate(date);
  const zoned = toZonedTime(date, timeZone);
  const wallEnd = new Date(zoned.getFullYear(), zoned.getMonth(), zoned.getDate(), 23, 59, 59, 999);
  return fromZonedTime(wallEnd, timeZone);
}

/**
 * Convert an organization-local calendar date (`YYYY-MM-DD`) and time
 * (`HH:MM`, 24h) into the corresponding UTC instant.
 */
export function zonedDateTimeToUtc(date: string, time: string, timeZone: string): Date {
  const result = fromZonedTime(`${date}T${time}:00`, timeZone);
  assertValidDate(result, 'fecha y hora');
  return result;
}

/**
 * Add calendar days while preserving wall-clock time in `timeZone` (so DST
 * transitions do not shift the local time, e.g. a 09:00 class stays at 09:00).
 */
export function addDaysInTimeZone(date: Date, days: number, timeZone: string): Date {
  assertValidDate(date);
  const zoned = toZonedTime(date, timeZone);
  const shiftedWall = new Date(
    zoned.getFullYear(),
    zoned.getMonth(),
    zoned.getDate() + days,
    zoned.getHours(),
    zoned.getMinutes(),
    zoned.getSeconds(),
    zoned.getMilliseconds(),
  );
  return fromZonedTime(shiftedWall, timeZone);
}

/** Whether `target` is within `horizonDays` after `now`, comparing calendar days in `timeZone`. */
export function isWithinBookingHorizon(
  now: Date,
  target: Date,
  horizonDays: number,
  timeZone: string,
): boolean {
  assertValidDate(now, 'now');
  assertValidDate(target, 'target');
  const limit = addDaysInTimeZone(now, horizonDays, timeZone);
  return target.getTime() <= endOfDayInTimeZone(limit, timeZone).getTime();
}

export function formatDateInTimeZone(date: Date, timeZone: string, locale: string): string {
  assertValidDate(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeInTimeZone(date: Date, timeZone: string, locale: string): string {
  assertValidDate(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatTimeInTimeZone(date: Date, timeZone: string, locale: string): string {
  assertValidDate(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatLongDateInTimeZone(date: Date, timeZone: string, locale: string): string {
  assertValidDate(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function getHourInTimeZone(date: Date, timeZone: string): number {
  assertValidDate(date);
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hour12: false,
  }).format(date);
  return Number.parseInt(hour, 10) % 24;
}
