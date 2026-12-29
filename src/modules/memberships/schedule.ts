import type { BillingPeriod, SubscriptionStatus } from './validation';

/**
 * Pure calendar-date helpers for membership billing. All dates are `YYYY-MM-DD`
 * strings (organization-local calendar days) so no timezone or DST shifts leak
 * into billing schedules.
 */

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parse(date: string): DateParts {
  const match = DATE_ONLY_PATTERN.exec(date);
  if (!match) throw new RangeError(`Fecha inválida: ${date}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Fecha inválida: ${date}`);
  }
  return { year, month, day };
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function format({ year, month, day }: DateParts): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Calendar day clamped to the last valid day of its month (31 → 28/29/30). */
export function clampDayToMonth(year: number, month: number, day: number): string {
  const clamped = Math.min(Math.max(1, Math.trunc(day)), daysInMonth(year, month));
  return format({ year, month, day: clamped });
}

/**
 * Advance a subscription billing date by one period.
 * - monthly: same `billing_day` next month (e.g. Jan 31 → Feb 28 → Mar 31).
 * - annual: same month next year, `billing_day` clamped (Feb 29 → Feb 28 → Feb 29).
 */
export function advanceBillingDate(
  fromDate: string,
  billingDay: number,
  period: BillingPeriod,
): string {
  const { year, month } = parse(fromDate);
  if (period === 'annual') {
    return clampDayToMonth(year + 1, month, billingDay);
  }
  if (month === 12) return clampDayToMonth(year + 1, 1, billingDay);
  return clampDayToMonth(year, month + 1, billingDay);
}

/** Whole calendar days from `fromDate` to `toDate` (negative when `toDate` is earlier). */
export function daysBetween(fromDate: string, toDate: string): number {
  const from = parse(fromDate);
  const to = parse(toDate);
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Subscription status derived from overdue invoices:
 * - no overdue balance → active
 * - overdue 1..gracePeriodDays days → grace
 * - overdue more than gracePeriodDays days → suspended
 */
export function statusFromOverdueDays(
  daysPastDue: number | null,
  gracePeriodDays: number,
): Extract<SubscriptionStatus, 'active' | 'grace' | 'suspended'> {
  if (daysPastDue === null || daysPastDue <= 0) return 'active';
  return daysPastDue <= Math.max(0, gracePeriodDays) ? 'grace' : 'suspended';
}

/** End date inclusive: a subscription is expired once the end date is before the run date. */
export function isExpiredOnDate(endDate: string | null, asOfDate: string): boolean {
  return endDate !== null && endDate < asOfDate;
}

/** Add (or subtract) whole calendar days to a `YYYY-MM-DD` string. */
export function addDaysToDateOnly(date: string, days: number): string {
  const { year, month, day } = parse(date);
  const shifted = new Date(Date.UTC(year, month - 1, day + Math.trunc(days)));
  return format({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  });
}

/** Spanish label for a billing period. */
export function getBillingPeriodLabel(period: BillingPeriod): string {
  return period === 'annual' ? 'Anual' : 'Mensual';
}

export const MAX_PERIODS_PER_RUN = 60;

/**
 * Billing periods due for a subscription up to `asOfDate` (inclusive of
 * `endDate`), plus the next billing date to store after the run. No proration.
 */
export function countDuePeriods(input: {
  nextInvoiceDate: string;
  billingDay: number;
  period: BillingPeriod;
  endDate: string | null;
  asOfDate: string;
}): { periods: string[]; nextDateAfter: string } {
  const periods: string[] = [];
  let scheduled = input.nextInvoiceDate;
  while (
    scheduled <= input.asOfDate &&
    (input.endDate === null || scheduled <= input.endDate) &&
    periods.length < MAX_PERIODS_PER_RUN
  ) {
    periods.push(scheduled);
    const next = advanceBillingDate(scheduled, input.billingDay, input.period);
    if (next <= scheduled) break;
    scheduled = next;
  }
  return { periods, nextDateAfter: scheduled };
}
