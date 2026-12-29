import { describe, expect, it } from 'vitest';
import {
  calculateDiscountMinor,
  calculateDiscountsMinor,
  formatMoney,
  minorUnitsToInput,
  parseMajorAmountToMinor,
} from '@/lib/money';
import {
  calculateInvoiceBalance,
  calculateInvoiceTotals,
  deriveInvoiceStatus,
  memberAccountBalance,
  planPaymentAllocations,
} from '@/modules/finance/calculations';
import {
  addDaysToDateOnly,
  advanceBillingDate,
  clampDayToMonth,
  countDuePeriods,
  daysBetween,
  isExpiredOnDate,
  statusFromOverdueDays,
} from '@/modules/memberships/schedule';
import { createChargeSchema, recordPaymentSchema } from '@/modules/finance/validation';
import {
  createDiscountSchema,
  createPlanSchema,
  createSubscriptionSchema,
  updateSubscriptionSchema,
} from '@/modules/memberships/validation';

describe('discount math', () => {
  it('calculates percentage discounts in basis points with half-up rounding', () => {
    expect(calculateDiscountMinor(100_000, { type: 'percentage', value: 1_250 })).toBe(12_500);
    // 33.333 % of 300 cents = 99.999 → 100
    expect(calculateDiscountMinor(300, { type: 'percentage', value: 3_333 })).toBe(100);
    // 50 % of 101 cents = 50.5 → 51
    expect(calculateDiscountMinor(101, { type: 'percentage', value: 5_000 })).toBe(51);
  });

  it('caps percentage and fixed discounts at the amount', () => {
    expect(calculateDiscountMinor(1_000, { type: 'percentage', value: 10_000 })).toBe(1_000);
    expect(calculateDiscountMinor(1_000, { type: 'percentage', value: 20_000 })).toBe(1_000);
    expect(calculateDiscountMinor(1_000, { type: 'fixed', value: 999_999 })).toBe(1_000);
    expect(calculateDiscountMinor(0, { type: 'fixed', value: 500 })).toBe(0);
  });

  it('stacks discounts sequentially without ever exceeding the original amount', () => {
    const result = calculateDiscountsMinor(100_000, [
      { type: 'percentage', value: 1_000 }, // 10 % → 10 000
      { type: 'fixed', value: 20_000 },
    ]);
    // 10 % of 100 000 = 10 000, then 20 000 fixed on the 90 000 remainder.
    expect(result).toEqual({ discountTotalCents: 30_000, netAmountCents: 70_000 });

    const capped = calculateDiscountsMinor(100_000, [
      { type: 'percentage', value: 8_000 },
      { type: 'fixed', value: 90_000 },
    ]);
    expect(capped).toEqual({ discountTotalCents: 100_000, netAmountCents: 0 });
  });

  it('a full scholarship (100 %) leaves a zero net amount', () => {
    expect(calculateDiscountsMinor(180_000_00, [{ type: 'percentage', value: 10_000 }])).toEqual({
      discountTotalCents: 180_000_00,
      netAmountCents: 0,
    });
  });

  it('rejects invalid discount rules', () => {
    expect(() => calculateDiscountMinor(-1, { type: 'fixed', value: 100 })).toThrow(RangeError);
    expect(() => calculateDiscountMinor(100, { type: 'fixed', value: -5 })).toThrow(RangeError);
    expect(() => calculateDiscountMinor(100, { type: 'fixed', value: 1.5 })).toThrow(RangeError);
  });
});

describe('money input and formatting for COP', () => {
  it('parses Colombian-formatted major amounts into integer centavos', () => {
    expect(parseMajorAmountToMinor('150.000', 'COP')).toBe(15_000_000);
    expect(parseMajorAmountToMinor('150.000,50', 'COP')).toBe(15_000_050);
    expect(parseMajorAmountToMinor('$ 1.234,56', 'COP')).toBe(123_456);
    expect(parseMajorAmountToMinor('0', 'COP')).toBe(0);
    expect(parseMajorAmountToMinor('abc', 'COP')).toBeNull();
    expect(parseMajorAmountToMinor('-10', 'COP')).toBeNull();
  });

  it('formats centavos without binary noise and round-trips to input strings', () => {
    expect(minorUnitsToInput(15_000_000, 'COP')).toBe('150000');
    expect(minorUnitsToInput(15_000_050, 'COP')).toBe('150000.5');
    expect(minorUnitsToInput(0, 'COP')).toBe('0');
    expect(formatMoney(15_000_000, { locale: 'es-CO', currency: 'COP' })).toContain('150.000');
  });
});

describe('invoice and payment calculations', () => {
  it('computes invoice totals from quantity, unit price and line discounts', () => {
    const totals = calculateInvoiceTotals([
      { quantity: 1, unitAmountCents: 180_000_00, discountCents: 18_000_00 },
      { quantity: 2, unitAmountCents: 25_000_00, discountCents: 0 },
      { quantity: 1, unitAmountCents: 90_000_00, discountCents: 90_000_00 },
    ]);
    expect(totals).toEqual({
      subtotalCents: 320_000_00,
      discountCents: 108_000_00,
      totalCents: 212_000_00,
    });
  });

  it('records a zero-total invoice (full scholarship) with zero balance', () => {
    const totals = calculateInvoiceTotals([
      { quantity: 1, unitAmountCents: 180_000_00, discountCents: 180_000_00 },
    ]);
    expect(totals.totalCents).toBe(0);
    expect(calculateInvoiceBalance(totals.totalCents, 0)).toBe(0);
    expect(
      deriveInvoiceStatus({
        currentStatus: 'issued',
        totalCents: 0,
        balanceCents: 0,
        dueDate: '2026-01-01',
        today: '2026-02-01',
      }),
    ).toBe('paid');
  });

  it('rejects inconsistent lines', () => {
    expect(() =>
      calculateInvoiceTotals([{ quantity: 0, unitAmountCents: 100, discountCents: 0 }]),
    ).toThrow(RangeError);
    expect(() =>
      calculateInvoiceTotals([{ quantity: 1, unitAmountCents: 100, discountCents: 200 }]),
    ).toThrow(RangeError);
    expect(() => calculateInvoiceBalance(100, -1)).toThrow(RangeError);
  });

  it('derives invoice status from balance, due date and current status', () => {
    const base = { totalCents: 1_000_000, dueDate: '2026-03-10', today: '2026-03-05' };
    expect(deriveInvoiceStatus({ ...base, currentStatus: 'issued', balanceCents: 1_000_000 })).toBe(
      'issued',
    );
    expect(deriveInvoiceStatus({ ...base, currentStatus: 'issued', balanceCents: 400_000 })).toBe(
      'partially_paid',
    );
    expect(deriveInvoiceStatus({ ...base, currentStatus: 'overdue', balanceCents: 0 })).toBe(
      'paid',
    );
    expect(
      deriveInvoiceStatus({
        ...base,
        currentStatus: 'issued',
        balanceCents: 1_000_000,
        dueDate: '2026-03-04',
      }),
    ).toBe('overdue');
    expect(deriveInvoiceStatus({ ...base, currentStatus: 'draft', balanceCents: 0 })).toBe('draft');
    expect(deriveInvoiceStatus({ ...base, currentStatus: 'void', balanceCents: 0 })).toBe('void');
  });

  it('plans payment allocations oldest-first with partial payment', () => {
    const plan = planPaymentAllocations({
      amountCents: 150_000_00,
      invoices: [
        { id: 'inv-1', balanceCents: 100_000_00 },
        { id: 'inv-2', balanceCents: 100_000_00 },
      ],
    });
    expect(plan).toEqual({
      allocations: [
        { invoiceId: 'inv-1', amountCents: 100_000_00 },
        { invoiceId: 'inv-2', amountCents: 50_000_00 },
      ],
      creditCents: 0,
    });
  });

  it('keeps overpayment as account credit', () => {
    const plan = planPaymentAllocations({
      amountCents: 130_000_00,
      invoices: [{ id: 'inv-1', balanceCents: 100_000_00 }],
    });
    expect(plan.allocations).toEqual([{ invoiceId: 'inv-1', amountCents: 100_000_00 }]);
    expect(plan.creditCents).toBe(30_000_00);
  });

  it('allocates only to the chosen invoice when one is preferred', () => {
    const plan = planPaymentAllocations({
      amountCents: 120_000_00,
      preferredInvoiceId: 'inv-2',
      invoices: [
        { id: 'inv-1', balanceCents: 50_000_00 },
        { id: 'inv-2', balanceCents: 70_000_00 },
      ],
    });
    expect(plan).toEqual({
      allocations: [{ invoiceId: 'inv-2', amountCents: 70_000_00 }],
      creditCents: 50_000_00,
    });
  });

  it('skips invoices with zero balance and computes member net balance', () => {
    const plan = planPaymentAllocations({
      amountCents: 10_000,
      invoices: [
        { id: 'paid', balanceCents: 0 },
        { id: 'open', balanceCents: 6_000 },
      ],
    });
    expect(plan.allocations).toEqual([{ invoiceId: 'open', amountCents: 6_000 }]);
    expect(plan.creditCents).toBe(4_000);
    expect(memberAccountBalance({ outstandingInvoiceCents: 50_000, creditCents: 20_000 })).toBe(
      30_000,
    );
  });
});

describe('billing schedule date math', () => {
  it('clamps billing day to the last day of shorter months', () => {
    expect(clampDayToMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDayToMonth(2028, 2, 31)).toBe('2028-02-29');
    expect(clampDayToMonth(2026, 4, 31)).toBe('2026-04-30');
  });

  it('advances monthly dates on the billing day across month ends', () => {
    expect(advanceBillingDate('2026-01-31', 31, 'monthly')).toBe('2026-02-28');
    expect(advanceBillingDate('2026-02-28', 31, 'monthly')).toBe('2026-03-31');
    expect(advanceBillingDate('2028-01-31', 31, 'monthly')).toBe('2028-02-29');
    expect(advanceBillingDate('2026-12-15', 15, 'monthly')).toBe('2027-01-15');
    expect(advanceBillingDate('2026-01-15', 10, 'monthly')).toBe('2026-02-10');
  });

  it('advances annual dates preserving month and clamping Feb 29', () => {
    expect(advanceBillingDate('2028-02-29', 29, 'annual')).toBe('2029-02-28');
    expect(advanceBillingDate('2029-02-28', 29, 'annual')).toBe('2030-02-28');
    expect(advanceBillingDate('2026-07-10', 31, 'annual')).toBe('2027-07-31');
    expect(advanceBillingDate('2026-04-30', 31, 'annual')).toBe('2027-04-30');
  });

  it('adds days and computes day differences on calendar dates', () => {
    expect(addDaysToDateOnly('2026-02-27', 2)).toBe('2026-03-01');
    expect(addDaysToDateOnly('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysToDateOnly('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-03-01', '2026-03-11')).toBe(10);
    expect(daysBetween('2026-03-11', '2026-03-01')).toBe(-10);
  });

  it('maps overdue days to active, grace and suspended', () => {
    expect(statusFromOverdueDays(null, 5)).toBe('active');
    expect(statusFromOverdueDays(0, 5)).toBe('active');
    expect(statusFromOverdueDays(1, 5)).toBe('grace');
    expect(statusFromOverdueDays(5, 5)).toBe('grace');
    expect(statusFromOverdueDays(6, 5)).toBe('suspended');
    expect(statusFromOverdueDays(1, 0)).toBe('suspended');
  });

  it('treats the subscription end date as inclusive', () => {
    expect(isExpiredOnDate('2026-06-30', '2026-06-30')).toBe(false);
    expect(isExpiredOnDate('2026-06-30', '2026-07-01')).toBe(true);
    expect(isExpiredOnDate(null, '2026-07-01')).toBe(false);
  });

  it('counts multiple due periods without proration until the end date', () => {
    const monthly = countDuePeriods({
      nextInvoiceDate: '2026-01-15',
      billingDay: 15,
      period: 'monthly',
      endDate: null,
      asOfDate: '2026-03-20',
    });
    expect(monthly.periods).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
    expect(monthly.nextDateAfter).toBe('2026-04-15');

    const bounded = countDuePeriods({
      nextInvoiceDate: '2026-01-15',
      billingDay: 15,
      period: 'monthly',
      endDate: '2026-02-20',
      asOfDate: '2026-03-20',
    });
    expect(bounded.periods).toEqual(['2026-01-15', '2026-02-15']);
    expect(bounded.nextDateAfter).toBe('2026-03-15');

    const annual = countDuePeriods({
      nextInvoiceDate: '2025-09-01',
      billingDay: 1,
      period: 'annual',
      endDate: null,
      asOfDate: '2026-09-01',
    });
    expect(annual.periods).toEqual(['2025-09-01', '2026-09-01']);
    expect(annual.nextDateAfter).toBe('2027-09-01');
  });
});

describe('billing validation schemas', () => {
  it('validates plan and discount inputs', () => {
    const plan = createPlanSchema.parse({
      name: 'Adulto mensual',
      priceCents: 18_000_000,
      billingPeriod: 'monthly',
      joiningFeeCents: 5_000_000,
    });
    expect(plan.gracePeriodDays).toBeNull();
    expect(plan.active).toBe(true);

    expect(
      createDiscountSchema.safeParse({
        name: 'Beca',
        reason: 'Beca deportiva',
        type: 'percentage',
        value: 10_001,
        scope: 'membership_plan',
        planId: null,
        category: 'scholarship',
      }).success,
    ).toBe(false);
    expect(
      createDiscountSchema.safeParse({
        name: 'Beca',
        reason: 'Beca deportiva',
        type: 'percentage',
        value: 10_000,
        scope: 'membership_plan',
        planId: null,
        category: 'scholarship',
      }).success,
    ).toBe(true);
  });

  it('rejects subscriptions whose end date precedes the start date', () => {
    const base = {
      memberId: '11111111-1111-4111-8111-111111111111',
      planId: '22222222-2222-4222-8222-222222222222',
      startDate: '2026-05-10',
      endDate: '2026-05-01',
    };
    expect(createSubscriptionSchema.safeParse(base).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...base, endDate: null }).success).toBe(true);
    expect(updateSubscriptionSchema.safeParse({ endDate: '2026-04-01' }).success).toBe(true);
  });

  it('requires a transfer reference for bank transfers and a member or invoice for payments', () => {
    const invoiceId = '33333333-3333-4333-8333-333333333333';
    expect(
      recordPaymentSchema.safeParse({
        invoiceId,
        amountCents: 10_000,
        method: 'bank_transfer',
        reference: null,
      }).success,
    ).toBe(false);
    expect(
      recordPaymentSchema.safeParse({
        invoiceId,
        amountCents: 10_000,
        method: 'bank_transfer',
        reference: 'TRX-123',
      }).success,
    ).toBe(true);
    expect(recordPaymentSchema.safeParse({ amountCents: 10_000, method: 'cash' }).success).toBe(
      false,
    );
    expect(
      createChargeSchema.safeParse({
        memberId: '11111111-1111-4111-8111-111111111111',
        type: 'one_off',
        description: 'Alquiler de cancha',
        amountCents: 0,
        dueDate: '2026-05-01',
      }).success,
    ).toBe(false);
  });
});
