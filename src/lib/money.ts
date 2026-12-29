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
