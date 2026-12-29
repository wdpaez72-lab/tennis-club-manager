import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatMoney } from '@/lib/money';
import { formatDateOnly } from '@/lib/format';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { sanitizePdfText } from '@/modules/finance/pdf';
import {
  AGING_BUCKET_LABELS,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  chargeTypeLabel,
} from './labels';
import type { AgingBucket } from './labels';
import type { ExpensesReport, FinancialSummary, IncomeReport, ReceivablesReport } from './service';

export interface SummaryReportOrganization {
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  locale: string;
  currency: string;
}

export interface SummaryReportPdfInput {
  organization: SummaryReportOrganization;
  summary: FinancialSummary;
  income: IncomeReport;
  receivables: ReceivablesReport;
  expenses: ExpensesReport;
  generatedAt: Date;
  timeZone: string;
}

/** Server-side PDF summary report (pdf-lib, standard fonts). */
export async function renderSummaryReportPdf(input: SummaryReportPdfInput): Promise<Uint8Array> {
  const { organization: org, summary, income, receivables, expenses } = input;
  const { locale, currency } = org;
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.15);
  const muted = rgb(0.42, 0.45, 0.5);
  const primary = rgb(0.07, 0.33, 0.24);
  const rule = rgb(0.84, 0.86, 0.89);
  const width = 595.28;
  const height = 841.89;
  const margin = 48;
  let page: PDFPage = doc.addPage([width, height]);
  let y = height - margin;

  const ensure = (space: number) => {
    if (y - space < margin + 24) {
      page = doc.addPage([width, height]);
      y = height - margin;
    }
  };
  const line = (
    text: string,
    options: { size?: number; bold?: boolean; color?: typeof ink } = {},
  ) => {
    const size = options.size ?? 10;
    ensure(size + 6);
    const wrapped = sanitizePdfText(text);
    const font: PDFFont = options.bold ? bold : regular;
    const maxWidth = width - margin * 2;
    let current = wrapped;
    if (font.widthOfTextAtSize(current, size) > maxWidth) {
      while (current.length > 1 && font.widthOfTextAtSize(`${current}...`, size) > maxWidth) {
        current = current.slice(0, -1);
      }
      current = `${current}...`;
    }
    page.drawText(current, { x: margin, y: y - size, size, font, color: options.color ?? ink });
    y -= size + 5;
  };
  const row = (label: string, value: string, options: { bold?: boolean } = {}) => {
    const size = options.bold ? 11 : 10;
    ensure(size + 6);
    const font: PDFFont = options.bold ? bold : regular;
    page.drawText(sanitizePdfText(label), {
      x: margin,
      y: y - size,
      size,
      font: options.bold ? bold : regular,
      color: options.bold ? ink : muted,
    });
    const valueText = sanitizePdfText(value);
    page.drawText(valueText, {
      x: width - margin - font.widthOfTextAtSize(valueText, size),
      y: y - size,
      size,
      font,
      color: ink,
    });
    y -= size + 6;
  };
  const separator = () => {
    ensure(10);
    page.drawLine({
      start: { x: margin, y },
      end: { x: width - margin, y },
      thickness: 0.8,
      color: rule,
    });
    y -= 10;
  };
  const heading = (text: string) => {
    y -= 6;
    ensure(24);
    line(text, { size: 12, bold: true, color: primary });
  };

  page.drawText(sanitizePdfText(org.name), {
    x: margin,
    y: y - 16,
    size: 16,
    font: bold,
    color: primary,
  });
  const title = 'REPORTE FINANCIERO';
  page.drawText(title, {
    x: width - margin - bold.widthOfTextAtSize(title, 15),
    y: y - 15,
    size: 15,
    font: bold,
    color: primary,
  });
  y -= 26;
  const contact = [org.address, [org.contactPhone, org.contactEmail].filter(Boolean).join(' · ')]
    .filter(Boolean)
    .join(' · ');
  if (contact) line(contact, { size: 8.5, color: muted });
  line(
    `Periodo: ${formatDateOnly(summary.from, locale)} – ${formatDateOnly(summary.to, locale)} · Corte de cartera: ${formatDateOnly(receivables.asOf, locale)}`,
    { size: 9, color: muted },
  );
  separator();

  heading('Resumen');
  row('Facturado en el período', money(summary.billedCents));
  row('Recaudado en el período', money(summary.collectedCents));
  row('Gastos del período', money(summary.expensesCents));
  row('Flujo neto (recaudado - gastos)', money(summary.netCashCents), { bold: true });
  row('Cartera pendiente', money(summary.outstandingCents));
  row('Cartera vencida', `${money(summary.overdueCents)} (${summary.overdueInvoicesCount})`);

  heading('Ingresos por método de pago');
  if (income.byPaymentMethod.length === 0)
    line('Sin pagos confirmados en el período.', { size: 9, color: muted });
  for (const item of income.byPaymentMethod) {
    row(
      `${PAYMENT_METHOD_LABELS[item.method]} (${item.paymentsCount})`,
      money(item.collectedCents),
    );
  }

  heading('Facturación por tipo de cargo');
  if (income.byChargeType.length === 0)
    line('Sin facturación en el período.', { size: 9, color: muted });
  for (const item of income.byChargeType) {
    row(`${chargeTypeLabel(item.type)} (${item.linesCount})`, money(item.billedCents));
  }

  heading('Cartera por antigüedad');
  (['current', '1_30', '31_60', 'over_60'] as AgingBucket[]).forEach((bucket) => {
    const entry = receivables.buckets[bucket];
    row(`${AGING_BUCKET_LABELS[bucket]} (${entry.count})`, money(entry.amountCents));
  });

  heading('Gastos por categoría');
  if (expenses.byCategory.length === 0)
    line('Sin gastos en el período.', { size: 9, color: muted });
  for (const item of expenses.byCategory) {
    row(`${EXPENSE_CATEGORY_LABELS[item.category]} (${item.count})`, money(item.amountCents));
  }

  separator();
  line(
    `Documento generado el ${formatDateTimeInTimeZone(input.generatedAt, input.timeZone, locale)}.`,
    { size: 8, color: muted },
  );
  return doc.save();
}
