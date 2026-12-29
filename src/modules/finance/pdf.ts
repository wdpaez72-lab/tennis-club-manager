import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatMoney } from '@/lib/money';
import { formatDateOnly } from '@/lib/format';
import { formatDateInTimeZone } from '@/lib/dates';
import type { InvoiceStatus, PaymentMethod, PaymentStatus } from './validation';
import type { MemberStatementData, StatementOrganization } from './statements';
import type { InvoiceView } from './invoices';
import type { PaymentView } from './payments';

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Borrador',
  issued: 'Emitida',
  partially_paid: 'Parcialmente pagada',
  paid: 'Pagada',
  overdue: 'Vencida',
  void: 'Anulada',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  bank_transfer: 'Transferencia bancaria',
  wompi: 'Wompi',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pendiente',
  confirmed: 'Confirmado',
  failed: 'Fallido',
  void: 'Anulado',
};

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  active: 'Activa',
  grace: 'En gracia',
  suspended: 'Suspendida',
  cancelled: 'Cancelada',
  expired: 'Vencida',
};

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const CONTENT_WIDTH = A4.width - MARGIN * 2;
const INK = rgb(0.1, 0.12, 0.15);
const MUTED = rgb(0.42, 0.45, 0.5);
const PRIMARY = rgb(0.07, 0.33, 0.24);
const RULE = rgb(0.84, 0.86, 0.89);
const SOFT = rgb(0.96, 0.97, 0.98);

/**
 * pdf-lib standard fonts use WinAnsi (Latin-1 + extras). Normalize typographic
 * punctuation and replace characters outside that set so text never throws.
 */
export function sanitizePdfText(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/[\u00A0\u202F\u2007]/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function money(cents: number, locale: string, currency: string): string {
  return formatMoney(cents, { locale, currency });
}

function dateLabel(date: string, locale: string): string {
  return formatDateOnly(date, locale);
}

function dateTimeLabel(date: Date, locale: string, timeZone: string): string {
  return formatDateInTimeZone(date, timeZone, locale);
}

class PdfWriter {
  private page!: PDFPage;
  private pages: PDFPage[] = [];
  private y = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
  ) {
    this.addPage();
  }

  addPage(): void {
    this.page = this.doc.addPage([A4.width, A4.height]);
    this.pages.push(this.page);
    this.y = A4.height - MARGIN;
  }

  ensure(space: number): void {
    if (this.y - space < MARGIN + 24) this.addPage();
  }

  get cursor(): number {
    return this.y;
  }

  set cursor(value: number) {
    this.y = value;
  }

  /** Move the vertical cursor down by `amount` points. */
  advance(amount: number): void {
    this.y -= amount;
  }

  font(bold: boolean): PDFFont {
    return bold ? this.bold : this.regular;
  }

  wrap(text: string, maxWidth: number, size: number, bold = false): string[] {
    const font = this.font(bold);
    const clean = sanitizePdfText(text);
    const lines: string[] = [];
    for (const paragraph of clean.split(/\r?\n/)) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        lines.push('');
        continue;
      }
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth || !current) {
          current = candidate;
        } else {
          lines.push(current);
          current = word;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  text(
    value: string,
    x: number,
    yTop: number,
    options: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {},
  ): void {
    const size = options.size ?? 10;
    this.page.drawText(sanitizePdfText(value), {
      x,
      y: yTop - size,
      size,
      font: this.font(options.bold ?? false),
      color: options.color ?? INK,
    });
  }

  textRight(
    value: string,
    rightX: number,
    yTop: number,
    options: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {},
  ): void {
    const size = options.size ?? 10;
    const clean = sanitizePdfText(value);
    const width = this.font(options.bold ?? false).widthOfTextAtSize(clean, size);
    this.text(clean, rightX - width, yTop, options);
  }

  /** Write wrapped text at the left margin and advance the cursor. */
  line(
    value: string,
    options: {
      x?: number;
      maxWidth?: number;
      size?: number;
      bold?: boolean;
      color?: ReturnType<typeof rgb>;
      lineHeight?: number;
      gapAfter?: number;
    } = {},
  ): void {
    const size = options.size ?? 10;
    const lineHeight = options.lineHeight ?? size * 1.4;
    const x = options.x ?? MARGIN;
    const maxWidth = options.maxWidth ?? CONTENT_WIDTH - (x - MARGIN);
    const lines = this.wrap(value, maxWidth, size, options.bold ?? false);
    for (const textLine of lines) {
      this.ensure(lineHeight);
      this.text(textLine, x, this.y, { size, bold: options.bold, color: options.color });
      this.y -= lineHeight;
    }
    if (options.gapAfter) this.y -= options.gapAfter;
  }

  /** Left label + right-aligned value on the same line. */
  keyValue(
    label: string,
    value: string,
    options: { size?: number; boldValue?: boolean; color?: ReturnType<typeof rgb> } = {},
  ): void {
    const size = options.size ?? 10;
    const lineHeight = size * 1.5;
    this.ensure(lineHeight);
    this.text(label, MARGIN, this.y, { size, color: MUTED });
    this.textRight(value, A4.width - MARGIN, this.y, {
      size,
      bold: options.boldValue,
      color: options.color,
    });
    this.y -= lineHeight;
  }

  rule(color: ReturnType<typeof rgb> = RULE, thickness = 0.8): void {
    this.ensure(thickness + 4);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4.width - MARGIN, y: this.y },
      thickness,
      color,
    });
    this.y -= thickness + 4;
  }

  fillRect(
    x: number,
    yTop: number,
    width: number,
    height: number,
    color: ReturnType<typeof rgb>,
  ): void {
    this.page.drawRectangle({
      x,
      y: yTop - height,
      width,
      height,
      color,
    });
  }

  hline(
    x1: number,
    x2: number,
    y: number,
    thickness = 0.6,
    color: ReturnType<typeof rgb> = RULE,
  ): void {
    this.page.drawLine({
      start: { x: x1, y },
      end: { x: x2, y },
      thickness,
      color,
    });
  }

  finalize(footer: string): void {
    const total = this.pages.length;
    this.pages.forEach((page, index) => {
      page.drawLine({
        start: { x: MARGIN, y: 38 },
        end: { x: A4.width - MARGIN, y: 38 },
        thickness: 0.6,
        color: RULE,
      });
      const footerText = sanitizePdfText(footer);
      page.drawText(footerText, {
        x: MARGIN,
        y: 24,
        size: 8,
        font: this.regular,
        color: MUTED,
      });
      const pageLabel = `Página ${index + 1} de ${total}`;
      const width = this.regular.widthOfTextAtSize(pageLabel, 8);
      page.drawText(pageLabel, {
        x: A4.width - MARGIN - width,
        y: 24,
        size: 8,
        font: this.regular,
        color: MUTED,
      });
    });
  }

  async save(): Promise<Uint8Array> {
    return this.doc.save();
  }
}

async function createWriter(): Promise<PdfWriter> {
  const doc = await PDFDocument.create();
  doc.setTitle('Tennis Club Manager');
  doc.setProducer('Tennis Club Manager');
  doc.setCreator('Tennis Club Manager');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return new PdfWriter(doc, regular, bold);
}

function drawOrganizationHeader(
  w: PdfWriter,
  org: StatementOrganization,
  docTitle: string,
  docNumber?: string,
): void {
  w.text(org.name, MARGIN, w.cursor, { size: 16, bold: true, color: PRIMARY });
  w.advance(22);
  const contact = [org.address, [org.contactPhone, org.contactEmail].filter(Boolean).join(' · ')]
    .filter((value): value is string => Boolean(value && value.trim()))
    .join(' · ');
  if (contact) {
    w.line(contact, {
      size: 8.5,
      color: MUTED,
      maxWidth: CONTENT_WIDTH * 0.6,
      lineHeight: 11,
    });
  }

  const titleY = A4.height - MARGIN;
  w.textRight(docTitle, A4.width - MARGIN, titleY, { size: 18, bold: true, color: PRIMARY });
  if (docNumber) {
    w.textRight(docNumber, A4.width - MARGIN, titleY - 24, { size: 11, bold: true });
  }
  if (w.cursor > titleY - 44) w.cursor = titleY - 44;
  w.rule(PRIMARY, 1.4);
}

function drawFootnoteNotice(w: PdfWriter, text: string, tone: 'info' | 'danger' = 'info'): void {
  w.ensure(30);
  w.cursor -= 6;
  w.line(text, {
    x: MARGIN + 8,
    maxWidth: CONTENT_WIDTH - 16,
    size: 8.5,
    color: tone === 'danger' ? rgb(0.7, 0.12, 0.12) : MUTED,
    lineHeight: 11,
    gapAfter: 4,
  });
}

export async function renderInvoicePdf(input: {
  organization: StatementOrganization;
  invoice: InvoiceView;
  timeZone: string;
}): Promise<Uint8Array> {
  const { organization: org, invoice, timeZone } = input;
  const { locale, currency } = org;
  const w = await createWriter();

  drawOrganizationHeader(w, org, 'FACTURA', invoice.number);
  w.line(`Estado: ${INVOICE_STATUS_LABELS[invoice.status]}`, {
    size: 9,
    color: invoice.status === 'overdue' ? rgb(0.7, 0.12, 0.12) : MUTED,
  });
  w.cursor -= 10;

  // Bill-to + dates block
  const blockTop = w.cursor;
  w.text('FACTURAR A', MARGIN, blockTop, { size: 8, bold: true, color: MUTED });
  w.line(invoice.member.fullName, { size: 11, bold: true, maxWidth: CONTENT_WIDTH * 0.55 });
  if (invoice.member.documentNumber) {
    w.line(`Documento: ${invoice.member.documentNumber}`, { size: 9, color: MUTED });
  }
  if (invoice.member.email) {
    w.line(invoice.member.email, { size: 9, color: MUTED, maxWidth: CONTENT_WIDTH * 0.55 });
  }
  const leftBottom = w.cursor;

  w.cursor = blockTop;
  w.keyValue('Emisión', dateLabel(invoice.issueDate, locale), { size: 9 });
  w.keyValue('Vencimiento', dateLabel(invoice.dueDate, locale), { size: 9 });
  w.keyValue('Moneda', currency, { size: 9 });
  w.cursor = Math.min(leftBottom, w.cursor) - 12;

  // Line items table
  const columns = {
    description: MARGIN,
    qty: 352,
    unit: 462,
    discount: 508,
    total: A4.width - MARGIN,
  };
  const descWidth = columns.qty - MARGIN - 34;
  const drawTableHead = () => {
    w.ensure(24);
    w.fillRect(MARGIN, w.cursor + 4, CONTENT_WIDTH, 20, SOFT);
    w.text('Descripción', columns.description + 4, w.cursor, {
      size: 8.5,
      bold: true,
      color: MUTED,
    });
    w.textRight('Cant.', columns.qty + 20, w.cursor, { size: 8.5, bold: true, color: MUTED });
    w.textRight('Valor unit.', columns.unit + 26, w.cursor, {
      size: 8.5,
      bold: true,
      color: MUTED,
    });
    w.textRight('Descuento', columns.discount + 28, w.cursor, {
      size: 8.5,
      bold: true,
      color: MUTED,
    });
    w.textRight('Total', columns.total, w.cursor, { size: 8.5, bold: true, color: MUTED });
    w.cursor -= 20;
  };
  drawTableHead();

  for (const line of invoice.lines) {
    const descLines = w.wrap(line.description, descWidth, 9.5);
    const rowHeight = Math.max(1, descLines.length) * 13 + 8;
    if (w.cursor - rowHeight < MARGIN + 24) {
      w.addPage();
      drawTableHead();
    }
    const rowTop = w.cursor;
    descLines.forEach((textLine, index) => {
      w.text(textLine, columns.description, rowTop - index * 13, { size: 9.5 });
    });
    w.textRight(String(line.quantity), columns.qty + 20, rowTop, { size: 9.5 });
    w.textRight(money(line.unitAmountCents, locale, currency), columns.unit + 26, rowTop, {
      size: 9.5,
    });
    w.textRight(money(line.discountCents, locale, currency), columns.discount + 28, rowTop, {
      size: 9.5,
      color: line.discountCents > 0 ? PRIMARY : MUTED,
    });
    w.textRight(money(line.lineTotalCents, locale, currency), columns.total, rowTop, {
      size: 9.5,
      bold: true,
    });
    w.cursor = rowTop - rowHeight;
    w.hline(MARGIN, A4.width - MARGIN, w.cursor + 3, 0.5, RULE);
  }

  // Totals
  w.cursor -= 12;
  w.ensure(112);
  const totalsX = 360;
  const totalsLabelX = totalsX;
  const totalsValueX = A4.width - MARGIN;
  const totalRow = (label: string, value: string, bold = false) => {
    const size = bold ? 11 : 9.5;
    w.text(label, totalsLabelX, w.cursor, { size, bold, color: bold ? INK : MUTED });
    w.textRight(value, totalsValueX, w.cursor, { size, bold });
    w.cursor -= bold ? 18 : 15;
  };
  totalRow('Subtotal', money(invoice.subtotalCents, locale, currency));
  totalRow('Descuento', `- ${money(invoice.discountCents, locale, currency)}`);
  w.hline(totalsLabelX, totalsValueX, w.cursor + 3, 0.8, RULE);
  w.cursor -= 4;
  totalRow('Total', money(invoice.totalCents, locale, currency), true);
  totalRow('Pagado', money(invoice.amountPaidCents, locale, currency));
  totalRow('Saldo pendiente', money(invoice.balanceCents, locale, currency), true);

  // Payments
  const payments = invoice.payments.filter(
    (payment) => payment.allocatedCents > 0 || payment.status === 'pending',
  );
  if (payments.length > 0) {
    w.cursor -= 14;
    w.ensure(40);
    w.text('PAGOS', MARGIN, w.cursor, { size: 8.5, bold: true, color: MUTED });
    w.cursor -= 16;
    for (const payment of payments) {
      w.ensure(18);
      const date = payment.paidAt
        ? dateTimeLabel(payment.paidAt, locale, timeZone)
        : dateTimeLabel(payment.createdAt, locale, timeZone);
      const ref = payment.receiptNumber ?? payment.reference ?? '—';
      const status = PAYMENT_STATUS_LABELS[payment.status];
      w.text(
        `${date} · ${PAYMENT_METHOD_LABELS[payment.method]} · ${ref} · ${status}`,
        MARGIN,
        w.cursor,
        { size: 9 },
      );
      w.textRight(
        money(
          payment.allocatedCents > 0 ? payment.allocatedCents : payment.amountCents,
          locale,
          currency,
        ),
        A4.width - MARGIN,
        w.cursor,
        { size: 9, bold: true },
      );
      w.cursor -= 14;
    }
  }

  if (invoice.status === 'void') {
    w.cursor -= 10;
    drawFootnoteNotice(
      w,
      `Factura anulada${invoice.voidReason ? `: ${invoice.voidReason}` : '.'} Este documento no es válido como cobro.`,
      'danger',
    );
  }
  drawFootnoteNotice(
    w,
    `Documento generado el ${dateTimeLabel(new Date(), locale, timeZone)}. Gracias por ser parte de ${org.name}.`,
  );

  w.finalize(`${org.name} · Factura ${invoice.number}`);
  return w.save();
}

export async function renderReceiptPdf(input: {
  organization: StatementOrganization;
  payment: PaymentView;
  timeZone: string;
}): Promise<Uint8Array> {
  const { organization: org, payment: view, timeZone } = input;
  const { locale, currency } = org;
  const payment = view.payment;
  const w = await createWriter();

  drawOrganizationHeader(w, org, 'RECIBO DE PAGO', payment.receiptNumber ?? 'Pendiente');
  w.line(`Estado: ${PAYMENT_STATUS_LABELS[payment.status]}`, {
    size: 9,
    color: payment.status === 'void' ? rgb(0.7, 0.12, 0.12) : MUTED,
  });
  w.cursor -= 12;

  w.text('RECIBIDO DE', MARGIN, w.cursor, { size: 8, bold: true, color: MUTED });
  w.cursor -= 14;
  w.line(view.member.fullName, { size: 12, bold: true });
  if (view.member.documentNumber) {
    w.line(`Documento: ${view.member.documentNumber}`, { size: 9, color: MUTED });
  }
  w.cursor -= 8;

  w.ensure(54);
  w.fillRect(MARGIN, w.cursor + 4, CONTENT_WIDTH, 48, SOFT);
  w.text('VALOR RECIBIDO', MARGIN + 12, w.cursor - 6, { size: 8, bold: true, color: MUTED });
  w.textRight(money(payment.amountCents, locale, currency), A4.width - MARGIN - 12, w.cursor - 16, {
    size: 20,
    bold: true,
    color: PRIMARY,
  });
  w.cursor -= 58;

  w.keyValue('Recibo', payment.receiptNumber ?? 'Pendiente de confirmación', { boldValue: true });
  w.keyValue('Método', PAYMENT_METHOD_LABELS[payment.method]);
  w.keyValue(
    'Fecha de pago',
    payment.paidAt ? dateTimeLabel(payment.paidAt, locale, timeZone) : '—',
  );
  if (payment.reference) w.keyValue('Referencia', payment.reference);
  if (view.invoiceNumber) w.keyValue('Factura', view.invoiceNumber);
  if (view.receivedByName) w.keyValue('Registrado por', view.receivedByName);
  if (view.confirmedByName) w.keyValue('Confirmado por', view.confirmedByName);
  if (payment.notes) w.keyValue('Notas', payment.notes);

  if (view.allocations.length > 0) {
    w.cursor -= 12;
    w.rule();
    w.text('APLICACIÓN DEL PAGO', MARGIN, w.cursor, { size: 8.5, bold: true, color: MUTED });
    w.cursor -= 16;
    for (const allocation of view.allocations) {
      w.ensure(16);
      w.text(`Factura ${allocation.invoiceNumber}`, MARGIN, w.cursor, { size: 9.5 });
      w.textRight(money(allocation.amountCents, locale, currency), A4.width - MARGIN, w.cursor, {
        size: 9.5,
        bold: true,
      });
      w.cursor -= 14;
    }
    if (view.creditCents > 0) {
      w.ensure(16);
      w.text('Crédito a favor del miembro', MARGIN, w.cursor, { size: 9.5, color: MUTED });
      w.textRight(money(view.creditCents, locale, currency), A4.width - MARGIN, w.cursor, {
        size: 9.5,
        color: PRIMARY,
      });
      w.cursor -= 14;
    }
  } else if (payment.status === 'confirmed') {
    w.cursor -= 10;
    drawFootnoteNotice(w, 'El pago quedó como crédito a favor del miembro.');
  }

  if (payment.status === 'pending') {
    w.cursor -= 10;
    drawFootnoteNotice(
      w,
      'Este recibo corresponde a un pago pendiente de confirmación por finanzas.',
    );
  }
  if (payment.status === 'void') {
    w.cursor -= 10;
    drawFootnoteNotice(
      w,
      `Pago anulado${payment.voidReason ? `: ${payment.voidReason}` : '.'} El recibo queda registrado como anulado.`,
      'danger',
    );
  }
  drawFootnoteNotice(
    w,
    `Documento generado el ${dateTimeLabel(new Date(), locale, timeZone)}. Gracias por su pago.`,
  );

  w.finalize(`${org.name} · Recibo ${payment.receiptNumber ?? 'pendiente'}`);
  return w.save();
}

export async function renderStatementPdf(input: {
  statement: MemberStatementData;
  timeZone: string;
}): Promise<Uint8Array> {
  const { statement, timeZone } = input;
  const {
    organization: org,
    locale,
    currency,
  } = {
    organization: statement.organization,
    locale: statement.organization.locale,
    currency: statement.organization.currency,
  };
  const w = await createWriter();

  drawOrganizationHeader(w, org, 'ESTADO DE CUENTA');
  w.line(`Corte: ${dateLabel(statement.asOfDate, locale)}`, { size: 9, color: MUTED });
  w.cursor -= 10;

  w.text('MIEMBRO', MARGIN, w.cursor, { size: 8, bold: true, color: MUTED });
  w.cursor -= 14;
  w.line(statement.member.fullName, { size: 12, bold: true });
  const memberDetails = [
    statement.member.documentNumber ? `Documento: ${statement.member.documentNumber}` : null,
    statement.member.email,
    statement.member.phone,
  ]
    .filter(Boolean)
    .join(' · ');
  if (memberDetails) w.line(memberDetails, { size: 9, color: MUTED });
  w.cursor -= 10;

  // Summary grid 2x2
  w.ensure(96);
  const boxWidth = (CONTENT_WIDTH - 12) / 2;
  const boxes: Array<{ label: string; value: string; emphasis?: boolean }> = [
    {
      label: 'Total facturado',
      value: money(statement.summary.totalBilledCents, locale, currency),
    },
    { label: 'Total pagado', value: money(statement.summary.totalPaidCents, locale, currency) },
    {
      label: 'Saldo pendiente',
      value: money(statement.summary.outstandingCents, locale, currency),
      emphasis: true,
    },
    { label: 'Crédito a favor', value: money(statement.summary.creditCents, locale, currency) },
  ];
  const gridTop = w.cursor;
  boxes.forEach((box, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = MARGIN + col * (boxWidth + 12);
    const top = gridTop - row * 48;
    w.fillRect(x, top, boxWidth, 42, SOFT);
    w.text(box.label.toUpperCase(), x + 10, top - 6, { size: 7.5, bold: true, color: MUTED });
    w.textRight(box.value, x + boxWidth - 10, top - 20, {
      size: 12,
      bold: true,
      color: box.emphasis ? PRIMARY : INK,
    });
  });
  w.cursor = gridTop - 100;
  w.keyValue(
    'Balance neto (saldo menos crédito)',
    money(statement.summary.balanceCents, locale, currency),
    {
      boldValue: true,
      color: statement.summary.balanceCents > 0 ? rgb(0.7, 0.12, 0.12) : PRIMARY,
    },
  );

  // Subscriptions
  w.cursor -= 8;
  w.ensure(40);
  w.text('MEMBRESÍAS', MARGIN, w.cursor, { size: 8.5, bold: true, color: MUTED });
  w.cursor -= 16;
  if (statement.subscriptions.length === 0) {
    w.line('Sin membresías registradas.', { size: 9, color: MUTED });
  } else {
    for (const sub of statement.subscriptions) {
      w.ensure(30);
      w.text(`${sub.planName} · ${sub.periodLabel}`, MARGIN, w.cursor, { size: 9.5, bold: true });
      w.textRight(
        SUBSCRIPTION_STATUS_LABELS[sub.status] ?? sub.status,
        A4.width - MARGIN,
        w.cursor,
        {
          size: 9,
        },
      );
      w.cursor -= 13;
      w.line(
        `Inicio ${dateLabel(sub.startDate, locale)}${sub.endDate ? ` · Fin ${dateLabel(sub.endDate, locale)}` : ''} · Próxima facturación ${dateLabel(sub.nextInvoiceDate, locale)}`,
        { size: 8.5, color: MUTED },
      );
      w.cursor -= 4;
    }
  }

  // Invoices
  w.cursor -= 8;
  w.ensure(40);
  w.text('FACTURAS', MARGIN, w.cursor, { size: 8.5, bold: true, color: MUTED });
  w.cursor -= 16;
  if (statement.invoices.length === 0) {
    w.line('Sin facturas registradas.', { size: 9, color: MUTED });
  } else {
    const head = () => {
      w.ensure(20);
      w.text('Número', MARGIN, w.cursor, { size: 8, bold: true, color: MUTED });
      w.text('Emisión', MARGIN + 80, w.cursor, { size: 8, bold: true, color: MUTED });
      w.text('Vence', MARGIN + 140, w.cursor, { size: 8, bold: true, color: MUTED });
      w.text('Estado', MARGIN + 200, w.cursor, { size: 8, bold: true, color: MUTED });
      w.textRight('Total', A4.width - MARGIN - 64, w.cursor, { size: 8, bold: true, color: MUTED });
      w.textRight('Saldo', A4.width - MARGIN, w.cursor, { size: 8, bold: true, color: MUTED });
      w.cursor -= 14;
      w.rule();
    };
    head();
    for (const invoice of statement.invoices) {
      if (w.cursor - 18 < MARGIN + 24) {
        w.addPage();
        head();
      }
      const rowTop = w.cursor;
      w.text(invoice.number, MARGIN, rowTop, { size: 9 });
      w.text(dateLabel(invoice.issueDate, locale), MARGIN + 80, rowTop, { size: 9 });
      w.text(dateLabel(invoice.dueDate, locale), MARGIN + 140, rowTop, { size: 9 });
      w.text(INVOICE_STATUS_LABELS[invoice.status], MARGIN + 200, rowTop, { size: 9 });
      w.textRight(money(invoice.totalCents, locale, currency), A4.width - MARGIN - 64, rowTop, {
        size: 9,
      });
      w.textRight(money(invoice.balanceCents, locale, currency), A4.width - MARGIN, rowTop, {
        size: 9,
        bold: invoice.balanceCents > 0,
      });
      w.cursor -= 16;
    }
  }

  // Payments
  w.cursor -= 10;
  w.ensure(36);
  w.text('PAGOS', MARGIN, w.cursor, { size: 8.5, bold: true, color: MUTED });
  w.cursor -= 16;
  if (statement.payments.length === 0) {
    w.line('Sin pagos registrados.', { size: 9, color: MUTED });
  } else {
    for (const payment of statement.payments) {
      w.ensure(18);
      const when = payment.paidAt ?? payment.createdAt;
      const label = `${payment.receiptNumber ?? 'Sin recibo'} · ${PAYMENT_METHOD_LABELS[payment.method]} · ${PAYMENT_STATUS_LABELS[payment.status]}${payment.status === 'void' ? ' (no cuenta)' : ''}`;
      w.text(label, MARGIN, w.cursor, { size: 9 });
      w.textRight(
        `${money(payment.amountCents, locale, currency)} · ${dateTimeLabel(when, locale, timeZone)}`,
        A4.width - MARGIN,
        w.cursor,
        { size: 9 },
      );
      w.cursor -= 15;
    }
  }

  drawFootnoteNotice(
    w,
    `Estado de cuenta generado el ${dateTimeLabel(statement.generatedAt, locale, timeZone)}. Los valores se expresan en ${currency}.`,
  );
  w.finalize(`${org.name} · Estado de cuenta de ${statement.member.fullName}`);
  return w.save();
}
