/**
 * Money helpers. All monetary amounts are stored as integer minor units
 * (centavos for COP) and only converted for display or input parsing.
 */
const fractionDigitsCache = new Map<string, number>();

export function getCurrencyFractionDigits(currency: string): number {
  const code = currency.toUpperCase();
  const cached = fractionDigitsCache.get(code);
  if (cached !== undefined) return cached;

  const digits =
    new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  fractionDigitsCache.set(code, digits);
  return digits;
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
