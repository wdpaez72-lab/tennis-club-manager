import { and, asc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { attachments, expenses, invoices, members, payments } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { fromMinorUnits, getCurrencyFractionDigits } from '@/lib/money';
import { toCsv } from '@/lib/csv';
import type { BillingActor } from '@/modules/memberships/access';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { zonedDateTimeToUtc } from '@/lib/dates';
import {
  AGING_BUCKET_LABELS,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_METHOD_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from './labels';
import {
  getReceivablesReport,
  requireDetailedReportPermission,
  resolveReportInput,
} from './service';
import type { ReportRangeInput } from './validation';

function amount(cents: number, currency: string): string {
  return fromMinorUnits(cents, currency).toFixed(getCurrencyFractionDigits(currency));
}

function rangeBounds(ctx: BillingActor, input: ReportRangeInput) {
  const range = resolveReportInput(ctx, input);
  const start = zonedDateTimeToUtc(range.from, '00:00', ctx.settings.timezone);
  const end = zonedDateTimeToUtc(addDaysToDateOnly(range.to, 1), '00:00', ctx.settings.timezone);
  return { range, start, end };
}

/** CSV export of invoices issued in the range (all statuses, ledger amounts). */
export async function buildInvoicesCsv(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<string> {
  requireDetailedReportPermission(ctx);
  const { range } = rangeBounds(ctx, input);
  const currency = ctx.settings.currency || 'COP';
  const rows = await executor
    .select({ invoice: invoices, firstName: members.firstName, lastName: members.lastName })
    .from(invoices)
    .innerJoin(
      members,
      and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
    )
    .where(
      and(
        eq(invoices.organizationId, ctx.organizationId),
        gte(invoices.issueDate, range.from),
        lte(invoices.issueDate, range.to),
      ),
    )
    .orderBy(asc(invoices.issueDate), asc(invoices.number));
  return toCsv([
    [
      'Factura',
      'Miembro',
      'Emisión',
      'Vencimiento',
      'Estado',
      'Subtotal',
      'Descuento',
      'Total',
      'Saldo',
      'Moneda',
    ],
    ...rows.map((row) => [
      row.invoice.number,
      `${row.firstName} ${row.lastName}`.trim(),
      row.invoice.issueDate,
      row.invoice.dueDate,
      INVOICE_STATUS_LABELS[row.invoice.status],
      amount(row.invoice.subtotalCents, row.invoice.currency || currency),
      amount(row.invoice.discountCents, row.invoice.currency || currency),
      amount(row.invoice.totalCents, row.invoice.currency || currency),
      amount(row.invoice.balanceCents, row.invoice.currency || currency),
      row.invoice.currency || currency,
    ]),
  ]);
}

/** CSV export of payments recorded in the range (confirmed, pending and voided). */
export async function buildPaymentsCsv(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<string> {
  requireDetailedReportPermission(ctx);
  const { start, end } = rangeBounds(ctx, input);
  const currency = ctx.settings.currency || 'COP';
  const rows = await executor
    .select({
      payment: payments,
      firstName: members.firstName,
      lastName: members.lastName,
      invoiceNumber: invoices.number,
    })
    .from(payments)
    .innerJoin(
      members,
      and(eq(members.id, payments.memberId), eq(members.organizationId, payments.organizationId)),
    )
    .leftJoin(
      invoices,
      and(
        eq(invoices.id, payments.invoiceId),
        eq(invoices.organizationId, payments.organizationId),
      ),
    )
    .where(
      and(
        eq(payments.organizationId, ctx.organizationId),
        gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, start),
        lt(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, end),
      ),
    )
    .orderBy(asc(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`), asc(payments.id));
  return toCsv([
    [
      'Recibo',
      'Fecha',
      'Estado',
      'Método',
      'Miembro',
      'Factura',
      'Monto',
      'Moneda',
      'Referencia',
      'ID transacción',
    ],
    ...rows.map((row) => [
      row.payment.receiptNumber ?? '',
      formatDateTimeInTimeZone(
        row.payment.paidAt ?? row.payment.createdAt,
        ctx.settings.timezone,
        ctx.settings.locale,
      ),
      PAYMENT_STATUS_LABELS[row.payment.status],
      PAYMENT_METHOD_LABELS[row.payment.method],
      `${row.firstName} ${row.lastName}`.trim(),
      row.invoiceNumber ?? '',
      amount(row.payment.amountCents, row.payment.currency || currency),
      row.payment.currency || currency,
      row.payment.reference ?? '',
      row.payment.gatewayTransactionId ?? '',
    ]),
  ]);
}

/** CSV export of expenses in the range (for finance/admin). */
export async function buildExpensesCsv(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<string> {
  requireDetailedReportPermission(ctx);
  const { range } = rangeBounds(ctx, input);
  const currency = ctx.settings.currency || 'COP';
  const rows = await executor
    .select({ expense: expenses, attachmentName: attachments.fileName })
    .from(expenses)
    .leftJoin(
      attachments,
      and(
        eq(attachments.id, expenses.attachmentId),
        eq(attachments.organizationId, expenses.organizationId),
      ),
    )
    .where(
      and(
        eq(expenses.organizationId, ctx.organizationId),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    )
    .orderBy(asc(expenses.expenseDate), asc(expenses.createdAt));
  return toCsv([
    [
      'Fecha',
      'Categoría',
      'Proveedor',
      'Descripción',
      'Método',
      'Referencia',
      'Monto',
      'Moneda',
      'Notas',
      'Adjunto',
    ],
    ...rows.map((row) => [
      row.expense.expenseDate,
      EXPENSE_CATEGORY_LABELS[row.expense.category],
      row.expense.vendor,
      row.expense.description,
      EXPENSE_METHOD_LABELS[row.expense.paymentMethod],
      row.expense.reference ?? '',
      amount(row.expense.amountCents, row.expense.currency || currency),
      row.expense.currency || currency,
      row.expense.notes ?? '',
      row.attachmentName ?? '',
    ]),
  ]);
}

/** CSV export of outstanding receivables and aging buckets as of `asOf`. */
export async function buildReceivablesCsv(
  ctx: BillingActor,
  input: { asOf?: string } = {},
  executor: DbExecutor = getDb(),
): Promise<string> {
  requireDetailedReportPermission(ctx);
  const report = await getReceivablesReport(ctx, input, executor);
  const currency = ctx.settings.currency || 'COP';
  return toCsv([
    [
      'Factura',
      'Miembro',
      'Emisión',
      'Vencimiento',
      'Estado',
      'Total',
      'Saldo',
      'Días vencidos',
      'Tramo',
    ],
    ...report.items.map((item) => [
      item.number,
      item.memberName,
      item.issueDate,
      item.dueDate,
      INVOICE_STATUS_LABELS[item.status],
      amount(item.totalCents, currency),
      amount(item.balanceCents, currency),
      item.daysOverdue,
      AGING_BUCKET_LABELS[item.bucket],
    ]),
  ]);
}
