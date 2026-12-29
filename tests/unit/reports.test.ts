import { describe, expect, it } from 'vitest';
import { csvResponse, escapeCsvValue, toCsv, UTF8_BOM } from '@/lib/csv';
import { renderSummaryReportPdf } from '@/modules/reports/pdf';
import {
  defaultMonthRange,
  MAX_REPORT_RANGE_DAYS,
  reportRangeSchema,
  resolveReportRange,
} from '@/modules/reports/validation';
import type { ExpensesReport, FinancialSummary, IncomeReport } from '@/modules/reports/service';
import type { ReceivablesReport } from '@/modules/reports/service';

describe('CSV helpers', () => {
  it('escapes separators, quotes, new lines and surrounding whitespace', () => {
    expect(escapeCsvValue('simple')).toBe('simple');
    expect(escapeCsvValue('Pérez, Ana')).toBe('"Pérez, Ana"');
    expect(escapeCsvValue('Ferretería "La Cancha"')).toBe('"Ferretería ""La Cancha"""');
    expect(escapeCsvValue('línea 1\nlínea 2')).toBe('"línea 1\nlínea 2"');
    expect(escapeCsvValue(' con espacio ')).toBe('" con espacio "');
    expect(escapeCsvValue(null)).toBe('');
    expect(escapeCsvValue(undefined)).toBe('');
    expect(escapeCsvValue(1_250)).toBe('1250');
    expect(escapeCsvValue(true)).toBe('true');
  });

  it('serializes RFC 4180 rows with a UTF-8 BOM and CRLF by default', () => {
    const csv = toCsv([
      ['Factura', 'Miembro', 'Total'],
      ['FAC-1', 'Pérez, Ana', 1200],
      ['FAC-2', 'Díaz "Pipe"', 0],
    ]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toBe(
      `${UTF8_BOM}Factura,Miembro,Total\r\nFAC-1,"Pérez, Ana",1200\r\nFAC-2,"Díaz ""Pipe""",0\r\n`,
    );
    const plain = toCsv([['a', 'b']], { bom: false, eol: '\n' });
    expect(plain).toBe('a,b\n');
    expect(escapeCsvValue('=SUM(A1:A2)')).toBe('=SUM(A1:A2)');
    // Values are data, not formulas: no automatic prefixing/mutation.
    expect(toCsv([], { bom: false })).toBe('');
  });

  it('builds a CSV response with attachment headers and a safe filename', () => {
    const response = csvResponse(`${UTF8_BOM}a,b\r\n`, 'gastos_2026.csv');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="gastos_2026.csv"',
    );
    const unsafe = csvResponse('x', 'mal"name\r\n.csv');
    expect(unsafe.headers.get('content-disposition')).toBe('attachment; filename="mal_name__.csv"');
  });
});

describe('report range validation', () => {
  const today = '2026-04-15';

  it('defaults to month-to-date in the club timezone date', () => {
    expect(defaultMonthRange(today)).toEqual({ from: '2026-04-01', to: '2026-04-15' });
    expect(resolveReportRange({}, today)).toEqual({
      from: '2026-04-01',
      to: '2026-04-15',
      groupBy: 'month',
    });
  });

  it('accepts explicit ranges/grouping and rejects inverted or oversized ranges', () => {
    expect(
      resolveReportRange({ from: '2026-01-01', to: '2026-03-31', groupBy: 'week' }, today),
    ).toEqual({ from: '2026-01-01', to: '2026-03-31', groupBy: 'week' });
    expect(() => resolveReportRange({ from: '2026-04-10', to: '2026-04-01' }, today)).toThrow(
      RangeError,
    );
    const tooLongFrom = '2024-01-01';
    const tooLongTo = '2026-04-15';
    expect(() => resolveReportRange({ from: tooLongFrom, to: tooLongTo }, today)).toThrow(
      RangeError,
    );
    expect(MAX_REPORT_RANGE_DAYS).toBe(731);
    // Exactly at the limit is accepted.
    const limitTo = '2025-12-31';
    expect(resolveReportRange({ from: '2024-01-01', to: limitTo }, today).to).toBe(limitTo);
  });

  it('validates query schemas (dates, grouping, export types)', () => {
    expect(reportRangeSchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(
      false,
    );
    expect(
      reportRangeSchema.safeParse({ from: '2026-02-01', to: '2026-03-01', groupBy: 'year' })
        .success,
    ).toBe(false);
    expect(
      reportRangeSchema.safeParse({ from: '2026-02-01', to: '2026-03-01', groupBy: 'day' }).success,
    ).toBe(true);
  });
});

describe('summary report PDF', () => {
  it('renders a printable PDF with every report section', async () => {
    const summary: FinancialSummary = {
      from: '2026-04-01',
      to: '2026-04-15',
      asOf: '2026-04-15',
      billedCents: 13_000_000,
      invoicesCount: 3,
      collectedCents: 26_000_000,
      paymentsCount: 5,
      expensesCents: 10_000_000,
      expensesCount: 3,
      netCashCents: 16_000_000,
      outstandingCents: 13_000_000,
      openInvoicesCount: 4,
      overdueCents: 9_000_000,
      overdueInvoicesCount: 3,
    };
    const income: IncomeReport = {
      from: summary.from,
      to: summary.to,
      groupBy: 'month',
      billedCents: summary.billedCents,
      collectedCents: summary.collectedCents,
      series: [{ period: '2026-04', billedCents: 13_000_000, collectedCents: 26_000_000 }],
      byChargeType: [
        { type: 'membership', billedCents: 10_000_000, linesCount: 1 },
        { type: 'one_off', billedCents: 3_000_000, linesCount: 2 },
      ],
      byPaymentMethod: [
        { method: 'cash', collectedCents: 15_000_000, paymentsCount: 3 },
        { method: 'wompi', collectedCents: 11_000_000, paymentsCount: 2 },
      ],
    };
    const receivables: ReceivablesReport = {
      asOf: '2026-04-15',
      totalCents: 13_000_000,
      count: 4,
      buckets: {
        current: { amountCents: 4_000_000, count: 1 },
        '1_30': { amountCents: 5_000_000, count: 1 },
        '31_60': { amountCents: 2_500_000, count: 1 },
        over_60: { amountCents: 1_500_000, count: 1 },
      },
      items: [],
    };
    const expenses: ExpensesReport = {
      from: summary.from,
      to: summary.to,
      groupBy: 'month',
      totalCents: 10_000_000,
      count: 3,
      byCategory: [
        { category: 'facilities', amountCents: 4_500_000, count: 1 },
        { category: 'utilities', amountCents: 3_500_000, count: 1 },
      ],
      byMethod: [
        { method: 'cash', amountCents: 4_500_000, count: 1 },
        { method: 'card', amountCents: 5_500_000, count: 2 },
      ],
      series: [{ period: '2026-04', amountCents: 10_000_000 }],
    };

    const bytes = await renderSummaryReportPdf({
      organization: {
        name: 'Club de Tenis “La Cancha” — Sede Norte',
        contactEmail: 'finanzas@club.test',
        contactPhone: '+57 300 000 0000',
        address: 'Calle 123 # 45-67, Bogotá',
        locale: 'es-CO',
        currency: 'COP',
      },
      summary,
      income,
      receivables,
      expenses,
      generatedAt: new Date('2026-04-15T15:00:00Z'),
      timeZone: 'America/Bogota',
    });

    expect(bytes.byteLength).toBeGreaterThan(1000);
    // PDF magic header and EOF marker.
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(new TextDecoder('latin1').decode(bytes.slice(-6))).toContain('%%EOF');
  });
});
