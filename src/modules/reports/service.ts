import { and, asc, count, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { charges, expenses, invoiceLines, invoices, members, payments } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { parseInput } from '@/lib/validation';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { addDaysToDateOnly, daysBetween } from '@/modules/memberships/schedule';
import type { ExpenseCategory, ExpensePaymentMethod } from '@/modules/expenses/validation';
import type { InvoiceStatus, PaymentMethod } from '@/modules/finance/validation';
import {
  receivablesQuerySchema,
  resolveReportRange,
  reportRangeSchema,
  type ReportGroupBy,
  type ReportRangeInput,
  type ResolvedReportRange,
} from './validation';
import type { AgingBucket } from './labels';

const ACTIVE_INVOICE_STATUSES: InvoiceStatus[] = ['issued', 'partially_paid', 'paid', 'overdue'];
const OPEN_INVOICE_STATUSES: InvoiceStatus[] = ['issued', 'partially_paid', 'overdue'];

export function requireReportSummaryPermission(ctx: BillingActor): void {
  requireStaffPermission(ctx, 'reports:view');
}

/** Detailed reports/exports are limited to finance/admin (manager only gets the summary). */
export function requireDetailedReportPermission(ctx: BillingActor): void {
  requireStaffPermission(ctx, 'reports:view');
  if (
    !ctx.permissions.includes('expenses:manage') &&
    !ctx.permissions.includes('invoices:manage')
  ) {
    throw new ForbiddenError('Tu rol solo puede consultar el resumen financiero.', {
      code: 'FORBIDDEN',
      details: { permission: 'reports:view', scope: 'summary' },
    });
  }
}

function todayKey(ctx: BillingActor): string {
  return getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
}

function resolveRange(ctx: BillingActor, input: Record<string, unknown>): ResolvedReportRange {
  const parsed: ReportRangeInput = parseInput(reportRangeSchema, input);
  try {
    return resolveReportRange(parsed, todayKey(ctx));
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : 'Rango de fechas inválido.');
  }
}

function rangeInstants(ctx: BillingActor, range: { from: string; to: string }) {
  const tz = ctx.settings.timezone;
  return {
    start: zonedDateTimeToUtc(range.from, '00:00', tz),
    end: zonedDateTimeToUtc(addDaysToDateOnly(range.to, 1), '00:00', tz),
  };
}

function periodExpressionForDate(
  column: ReturnType<typeof sql> | typeof invoices.issueDate | typeof expenses.expenseDate,
  groupBy: ReportGroupBy,
) {
  if (groupBy === 'day') return sql<string>`to_char(${column}, 'YYYY-MM-DD')`;
  if (groupBy === 'week') return sql<string>`to_char(date_trunc('week', ${column}), 'YYYY-MM-DD')`;
  return sql<string>`to_char(${column}, 'YYYY-MM')`;
}

// ---------------------------------------------------------------------------
// Summary (available to every role with reports:view, e.g. club manager)
// ---------------------------------------------------------------------------

export interface FinancialSummary {
  from: string;
  to: string;
  asOf: string;
  billedCents: number;
  invoicesCount: number;
  collectedCents: number;
  paymentsCount: number;
  expensesCents: number;
  expensesCount: number;
  netCashCents: number;
  outstandingCents: number;
  openInvoicesCount: number;
  overdueCents: number;
  overdueInvoicesCount: number;
}

export async function getFinancialSummary(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<FinancialSummary> {
  requireReportSummaryPermission(ctx);
  const range = resolveRange(ctx, input);
  const { start, end } = rangeInstants(ctx, range);
  const today = todayKey(ctx);
  const org = ctx.organizationId;

  const [billedRow] = await executor
    .select({
      value: sql<string>`coalesce(sum(${invoices.totalCents}), 0)`,
      count: count(),
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, org),
        inArray(invoices.status, ACTIVE_INVOICE_STATUSES),
        gte(invoices.issueDate, range.from),
        lte(invoices.issueDate, range.to),
      ),
    );
  const [collectedRow] = await executor
    .select({
      value: sql<string>`coalesce(sum(${payments.amountCents}), 0)`,
      count: count(),
    })
    .from(payments)
    .where(
      and(
        eq(payments.organizationId, org),
        eq(payments.status, 'confirmed'),
        gte(payments.paidAt, start),
        lt(payments.paidAt, end),
      ),
    );
  const [expensesRow] = await executor
    .select({
      value: sql<string>`coalesce(sum(${expenses.amountCents}), 0)`,
      count: count(),
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, org),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    );
  const [openRow] = await executor
    .select({
      count: count(),
      balance: sql<string>`coalesce(sum(${invoices.balanceCents}), 0)`,
      overdueBalance: sql<string>`coalesce(sum(case when ${invoices.dueDate} < ${today} then ${invoices.balanceCents} else 0 end), 0)`,
      overdueCount: sql<string>`coalesce(sum(case when ${invoices.dueDate} < ${today} then 1 else 0 end), 0)`,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, org),
        inArray(invoices.status, OPEN_INVOICE_STATUSES),
        sql`${invoices.balanceCents} > 0`,
      ),
    );

  const billedCents = Number(billedRow?.value ?? 0);
  const collectedCents = Number(collectedRow?.value ?? 0);
  const expensesCents = Number(expensesRow?.value ?? 0);
  return {
    from: range.from,
    to: range.to,
    asOf: today,
    billedCents,
    invoicesCount: Number(billedRow?.count ?? 0),
    collectedCents,
    paymentsCount: Number(collectedRow?.count ?? 0),
    expensesCents,
    expensesCount: Number(expensesRow?.count ?? 0),
    netCashCents: collectedCents - expensesCents,
    outstandingCents: Number(openRow?.balance ?? 0),
    openInvoicesCount: Number(openRow?.count ?? 0),
    overdueCents: Number(openRow?.overdueBalance ?? 0),
    overdueInvoicesCount: Number(openRow?.overdueCount ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Income report (finance/admin)
// ---------------------------------------------------------------------------

export interface IncomeReport {
  from: string;
  to: string;
  groupBy: ReportGroupBy;
  billedCents: number;
  collectedCents: number;
  series: Array<{ period: string; billedCents: number; collectedCents: number }>;
  byChargeType: Array<{ type: string; billedCents: number; linesCount: number }>;
  byPaymentMethod: Array<{ method: PaymentMethod; collectedCents: number; paymentsCount: number }>;
}

export async function getIncomeReport(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<IncomeReport> {
  requireDetailedReportPermission(ctx);
  const range = resolveRange(ctx, input);
  const { start, end } = rangeInstants(ctx, range);
  const org = ctx.organizationId;
  const tz = ctx.settings.timezone;

  const typeExpr = sql<string>`coalesce(${charges.type}::text, ${invoiceLines.sourceType}, 'other')`;
  const typeRows = await executor
    .select({
      type: typeExpr,
      billedCents: sql<string>`coalesce(sum(${invoiceLines.lineTotalCents}), 0)`,
      linesCount: count(),
    })
    .from(invoiceLines)
    .innerJoin(
      invoices,
      and(
        eq(invoices.id, invoiceLines.invoiceId),
        eq(invoices.organizationId, invoiceLines.organizationId),
      ),
    )
    .leftJoin(
      charges,
      and(
        eq(charges.id, invoiceLines.chargeId),
        eq(charges.organizationId, invoiceLines.organizationId),
      ),
    )
    .where(
      and(
        eq(invoiceLines.organizationId, org),
        inArray(invoices.status, ACTIVE_INVOICE_STATUSES),
        gte(invoices.issueDate, range.from),
        lte(invoices.issueDate, range.to),
      ),
    )
    .groupBy(typeExpr);

  const methodRows = await executor
    .select({
      method: payments.method,
      collectedCents: sql<string>`coalesce(sum(${payments.amountCents}), 0)`,
      paymentsCount: count(),
    })
    .from(payments)
    .where(
      and(
        eq(payments.organizationId, org),
        eq(payments.status, 'confirmed'),
        gte(payments.paidAt, start),
        lt(payments.paidAt, end),
      ),
    )
    .groupBy(payments.method);

  const invoicePeriod = periodExpressionForDate(invoices.issueDate, range.groupBy);
  const invoiceSeries = await executor
    .select({
      period: invoicePeriod,
      billedCents: sql<string>`coalesce(sum(${invoices.totalCents}), 0)`,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, org),
        inArray(invoices.status, ACTIVE_INVOICE_STATUSES),
        gte(invoices.issueDate, range.from),
        lte(invoices.issueDate, range.to),
      ),
    )
    .groupBy(invoicePeriod);

  // The timezone is rendered as an escaped literal (not a bind parameter) so
  // PostgreSQL recognizes the same expression in SELECT and GROUP BY.
  const tzLiteral = sql.raw(`'${tz.replace(/'/g, "''")}'`);
  const localPaidDate = sql`(${payments.paidAt} at time zone ${tzLiteral})::date`;
  const paymentPeriod = periodExpressionForDate(localPaidDate, range.groupBy);
  const paymentSeries = await executor
    .select({
      period: paymentPeriod,
      collectedCents: sql<string>`coalesce(sum(${payments.amountCents}), 0)`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.organizationId, org),
        eq(payments.status, 'confirmed'),
        gte(payments.paidAt, start),
        lt(payments.paidAt, end),
      ),
    )
    .groupBy(paymentPeriod);

  const seriesMap = new Map<
    string,
    { period: string; billedCents: number; collectedCents: number }
  >();
  for (const row of invoiceSeries) {
    if (!row.period) continue;
    const entry = seriesMap.get(row.period) ?? {
      period: row.period,
      billedCents: 0,
      collectedCents: 0,
    };
    entry.billedCents += Number(row.billedCents ?? 0);
    seriesMap.set(row.period, entry);
  }
  for (const row of paymentSeries) {
    if (!row.period) continue;
    const entry = seriesMap.get(row.period) ?? {
      period: row.period,
      billedCents: 0,
      collectedCents: 0,
    };
    entry.collectedCents += Number(row.collectedCents ?? 0);
    seriesMap.set(row.period, entry);
  }
  const series = [...seriesMap.values()].sort((a, b) => a.period.localeCompare(b.period));

  const byChargeType = typeRows
    .map((row) => ({
      type: row.type,
      billedCents: Number(row.billedCents ?? 0),
      linesCount: Number(row.linesCount ?? 0),
    }))
    .sort((a, b) => b.billedCents - a.billedCents);
  const byPaymentMethod = methodRows
    .map((row) => ({
      method: row.method,
      collectedCents: Number(row.collectedCents ?? 0),
      paymentsCount: Number(row.paymentsCount ?? 0),
    }))
    .sort((a, b) => b.collectedCents - a.collectedCents);

  return {
    from: range.from,
    to: range.to,
    groupBy: range.groupBy,
    billedCents: byChargeType.reduce((total, row) => total + row.billedCents, 0),
    collectedCents: byPaymentMethod.reduce((total, row) => total + row.collectedCents, 0),
    series,
    byChargeType,
    byPaymentMethod,
  };
}

// ---------------------------------------------------------------------------
// Receivables & aging (finance/admin)
// ---------------------------------------------------------------------------

export interface ReceivableItem {
  invoiceId: string;
  number: string;
  memberId: string;
  memberName: string;
  issueDate: string;
  dueDate: string;
  status: InvoiceStatus;
  totalCents: number;
  balanceCents: number;
  daysOverdue: number;
  bucket: AgingBucket;
}

export interface ReceivablesReport {
  asOf: string;
  totalCents: number;
  count: number;
  buckets: Record<AgingBucket, { amountCents: number; count: number }>;
  items: ReceivableItem[];
}

export function agingBucketFor(
  dueDate: string,
  asOf: string,
): { daysOverdue: number; bucket: AgingBucket } {
  const daysOverdue = Math.max(0, daysBetween(dueDate, asOf));
  let bucket: AgingBucket = 'current';
  if (daysOverdue > 60) bucket = 'over_60';
  else if (daysOverdue > 30) bucket = '31_60';
  else if (daysOverdue > 0) bucket = '1_30';
  return { daysOverdue, bucket };
}

export async function getReceivablesReport(
  ctx: BillingActor,
  input: { asOf?: string } = {},
  executor: DbExecutor = getDb(),
): Promise<ReceivablesReport> {
  requireDetailedReportPermission(ctx);
  const parsed = parseInput(receivablesQuerySchema, input);
  const asOf = parsed.asOf ?? todayKey(ctx);
  const org = ctx.organizationId;
  const rows = await executor
    .select({
      invoice: invoices,
      firstName: members.firstName,
      lastName: members.lastName,
    })
    .from(invoices)
    .innerJoin(
      members,
      and(eq(members.id, invoices.memberId), eq(members.organizationId, invoices.organizationId)),
    )
    .where(
      and(
        eq(invoices.organizationId, org),
        inArray(invoices.status, OPEN_INVOICE_STATUSES),
        sql`${invoices.balanceCents} > 0`,
        lte(invoices.issueDate, asOf),
      ),
    )
    .orderBy(asc(invoices.dueDate), asc(invoices.number));

  const buckets: ReceivablesReport['buckets'] = {
    current: { amountCents: 0, count: 0 },
    '1_30': { amountCents: 0, count: 0 },
    '31_60': { amountCents: 0, count: 0 },
    over_60: { amountCents: 0, count: 0 },
  };
  let totalCents = 0;
  const items: ReceivableItem[] = rows.map((row) => {
    const { daysOverdue, bucket } = agingBucketFor(row.invoice.dueDate, asOf);
    buckets[bucket].amountCents += row.invoice.balanceCents;
    buckets[bucket].count += 1;
    totalCents += row.invoice.balanceCents;
    return {
      invoiceId: row.invoice.id,
      number: row.invoice.number,
      memberId: row.invoice.memberId,
      memberName: `${row.firstName} ${row.lastName}`.trim(),
      issueDate: row.invoice.issueDate,
      dueDate: row.invoice.dueDate,
      status: row.invoice.status,
      totalCents: row.invoice.totalCents,
      balanceCents: row.invoice.balanceCents,
      daysOverdue,
      bucket,
    };
  });

  return { asOf, totalCents, count: items.length, buckets, items };
}

// ---------------------------------------------------------------------------
// Expenses report (finance/admin)
// ---------------------------------------------------------------------------

export interface ExpensesReport {
  from: string;
  to: string;
  groupBy: ReportGroupBy;
  totalCents: number;
  count: number;
  byCategory: Array<{ category: ExpenseCategory; amountCents: number; count: number }>;
  byMethod: Array<{ method: ExpensePaymentMethod; amountCents: number; count: number }>;
  series: Array<{ period: string; amountCents: number }>;
}

export async function getExpensesReport(
  ctx: BillingActor,
  input: ReportRangeInput = {},
  executor: DbExecutor = getDb(),
): Promise<ExpensesReport> {
  requireDetailedReportPermission(ctx);
  const range = resolveRange(ctx, input);
  const org = ctx.organizationId;

  const [totalRow] = await executor
    .select({
      value: sql<string>`coalesce(sum(${expenses.amountCents}), 0)`,
      count: count(),
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, org),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    );

  const categoryRows = await executor
    .select({
      category: expenses.category,
      amountCents: sql<string>`coalesce(sum(${expenses.amountCents}), 0)`,
      count: count(),
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, org),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    )
    .groupBy(expenses.category);
  const methodRows = await executor
    .select({
      method: expenses.paymentMethod,
      amountCents: sql<string>`coalesce(sum(${expenses.amountCents}), 0)`,
      count: count(),
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, org),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    )
    .groupBy(expenses.paymentMethod);
  const periodExpr = periodExpressionForDate(expenses.expenseDate, range.groupBy);
  const seriesRows = await executor
    .select({
      period: periodExpr,
      amountCents: sql<string>`coalesce(sum(${expenses.amountCents}), 0)`,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, org),
        gte(expenses.expenseDate, range.from),
        lte(expenses.expenseDate, range.to),
      ),
    )
    .groupBy(periodExpr);

  return {
    from: range.from,
    to: range.to,
    groupBy: range.groupBy,
    totalCents: Number(totalRow?.value ?? 0),
    count: Number(totalRow?.count ?? 0),
    byCategory: categoryRows
      .map((row) => ({
        category: row.category,
        amountCents: Number(row.amountCents ?? 0),
        count: Number(row.count ?? 0),
      }))
      .sort((a, b) => b.amountCents - a.amountCents),
    byMethod: methodRows
      .map((row) => ({
        method: row.method,
        amountCents: Number(row.amountCents ?? 0),
        count: Number(row.count ?? 0),
      }))
      .sort((a, b) => b.amountCents - a.amountCents),
    series: seriesRows
      .filter((row) => row.period !== null)
      .map((row) => ({ period: row.period as string, amountCents: Number(row.amountCents ?? 0) }))
      .sort((a, b) => a.period.localeCompare(b.period)),
  };
}

export { todayKey as reportTodayKey, resolveRange as resolveReportInput };
