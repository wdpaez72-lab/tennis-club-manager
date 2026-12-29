/**
 * Money helpers. All monetary amounts are stored as integer minor units
 * (centavos for COP) and only converted for display or input parsing.
 */

/**
 * Currencies with zero decimal places in ISO 4217. Everything else uses two.
 *
 * This is intentionally a fixed table instead of reading
 * `Intl.NumberFormat(...).resolvedOptions().maximumFractionDigits`: CLDR 48
 * (shipped with newer Node/ICU builds) changed the default display digits for
 * COP to 0, which would silently change how persisted `*_minor` values are
 * converted depending on the runtime. Storage semantics must not depend on the
 * ICU version, so the exponent is pinned here. `formatMoney` still uses
 * `Intl` for locale-aware display.
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'UYI',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

/** Number of decimal places used to convert between major and minor units. */
export function getCurrencyFractionDigits(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 0 : 2;
}

function assertMinorUnits(value: number, label = 'amountMinor'): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(
      `${label} debe ser un entero seguro en unidades menores (recibido: ${value}).`,
    );
  }
}

/** Convert a major-unit amount (e.g. 12500.50 COP) to integer minor units. */
export function toMinorUnits(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError(`Monto inválido: ${amount}.`);
  }
  const factor = 10 ** getCurrencyFractionDigits(currency);
  return Math.round(amount * factor);
}

/** Convert integer minor units back to a major-unit decimal number. */
export function fromMinorUnits(minorUnits: number, currency: string): number {
  assertMinorUnits(minorUnits);
  return minorUnits / 10 ** getCurrencyFractionDigits(currency);
}

/**
 * Format integer minor units using the club's locale and currency, e.g.
 * `formatMoney(15000000, { locale: 'es-CO', currency: 'COP' })` → "$ 150.000".
 */
export function formatMoney(
  minorUnits: number,
  options: { locale: string; currency: string },
): string {
  assertMinorUnits(minorUnits);
  return new Intl.NumberFormat(options.locale, {
    style: 'currency',
    currency: options.currency.toUpperCase(),
  }).format(fromMinorUnits(minorUnits, options.currency));
}

/** Sum integer minor-unit amounts, rejecting non-integer input. */
export function sumMinor(values: readonly number[]): number {
  return values.reduce((total, value) => {
    assertMinorUnits(value);
    return total + value;
  }, 0);
}

/** Apply a percentage (0–100) to a minor-unit amount, rounding to the nearest minor unit. */
export function applyPercentage(amountMinor: number, percentage: number): number {
  assertMinorUnits(amountMinor);
  if (!Number.isFinite(percentage)) {
    throw new RangeError(`Porcentaje inválido: ${percentage}.`);
  }
  return Math.round((amountMinor * percentage) / 100);
}

/**
 * Discount as stored in the database:
 * - `percentage`: `value` is expressed in basis points (100 = 1 %, 10000 = 100 %).
 * - `fixed`: `value` is an amount in integer minor units (centavos for COP).
 */
export interface DiscountRule {
  type: 'percentage' | 'fixed';
  value: number;
}

function assertDiscountRule(rule: DiscountRule): void {
  if (!Number.isSafeInteger(rule.value) || rule.value < 0) {
    throw new RangeError(`Valor de descuento inválido: ${rule.value}.`);
  }
}

/**
 * Discount amount for a single rule applied to `amountMinor`, rounded half-up
 * to the nearest minor unit and capped at the amount (never negative).
 */
export function calculateDiscountMinor(amountMinor: number, rule: DiscountRule): number {
  assertMinorUnits(amountMinor);
  if (amountMinor < 0) throw new RangeError(`Monto inválido: ${amountMinor}.`);
  assertDiscountRule(rule);
  if (amountMinor === 0 || rule.value === 0) return 0;

  if (rule.type === 'percentage') {
    const basisPoints = Math.min(rule.value, 10_000);
    return Math.min(amountMinor, Math.round((amountMinor * basisPoints) / 10_000));
  }
  return Math.min(amountMinor, rule.value);
}

/**
 * Apply several discounts in order. Each rule is calculated over the running
 * balance left by the previous one, so stacked discounts never exceed the
 * original amount and a 100 % scholarship always leaves zero.
 */
export function calculateDiscountsMinor(
  amountMinor: number,
  rules: readonly DiscountRule[],
): { discountTotalCents: number; netAmountCents: number } {
  assertMinorUnits(amountMinor);
  if (amountMinor < 0) throw new RangeError(`Monto inválido: ${amountMinor}.`);

  let remaining = amountMinor;
  for (const rule of rules) {
    remaining -= calculateDiscountMinor(remaining, rule);
  }
  return { discountTotalCents: amountMinor - remaining, netAmountCents: remaining };
}

/** Format a minor-unit amount as a plain decimal string suitable for number inputs. */
export function minorUnitsToInput(minorUnits: number, currency: string): string {
  assertMinorUnits(minorUnits);
  const digits = getCurrencyFractionDigits(currency);
  const factor = 10 ** digits;
  const whole = Math.trunc(minorUnits / factor);
  if (digits === 0) return String(whole);
  const fraction = Math.abs(minorUnits % factor)
    .toString()
    .padStart(digits, '0')
    .replace(/0+$/, '');
  return fraction.length > 0 ? `${whole}.${fraction}` : String(whole);
}

/**
 * Parse a user-entered major-unit amount ("150000", "150000,50", "$ 1.200")
 * into integer minor units. Returns `null` when the input is not a valid
 * non-negative amount. Colombian formatting (thousands `.` and decimal `,`) is
 * accepted; digits are always interpreted in major units.
 */
export function parseMajorAmountToMinor(
  input: string | number,
  currency: string,
  options?: { allowNegative?: boolean },
): number | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    if (!options?.allowNegative && input < 0) return null;
    return toMinorUnits(input, currency);
  }
  let text = input.trim();
  if (text === '') return null;
  text = text.replace(/\s|\$/g, '');
  if (text.includes(',')) {
    // "1.234,56" → "1234.56"
    text = text.replace(/\./g, '').replace(',', '.');
  } else if ((text.match(/\./g) ?? []).length > 1) {
    // "1.234.567" → "1234567"
    text = text.replace(/\./g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    // "150.000" is thousands formatting in es-CO, not 150 with decimals.
    text = text.replace(/\./g, '');
  }
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (!options?.allowNegative && value < 0) return null;
  const factor = 10 ** getCurrencyFractionDigits(currency);
  // Avoid binary float noise such as 0.29 * 100 = 28.999999999999996.
  const scaled = Math.round(value * factor * 1e6) / 1e6;
  const minor = Math.round(scaled);
  if (!Number.isSafeInteger(minor)) return null;
  return minor;
}
