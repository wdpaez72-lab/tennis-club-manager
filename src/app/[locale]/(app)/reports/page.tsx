import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  BarChart3,
  CircleDollarSign,
  Download,
  FileDown,
  FileText,
  HandCoins,
  ReceiptText,
  TrendingDown,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { daysBetween } from '@/modules/memberships/schedule';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import {
  getExpensesReport,
  getFinancialSummary,
  getIncomeReport,
  getReceivablesReport,
  reportTodayKey,
} from '@/modules/reports/service';
import {
  MAX_REPORT_RANGE_DAYS,
  REPORT_GROUP_BY,
  defaultMonthRange,
  type ReportGroupBy,
} from '@/modules/reports/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Reports');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone = 'default',
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'positive' | 'negative';
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-2 p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon
            className={
              tone === 'positive'
                ? 'size-4 shrink-0 text-success'
                : tone === 'negative'
                  ? 'size-4 shrink-0 text-destructive'
                  : 'size-4 shrink-0 text-primary'
            }
            aria-hidden="true"
          />
          <span className="min-w-0">{label}</span>
        </p>
        <p
          className={
            tone === 'negative'
              ? 'text-xl font-semibold tabular-nums text-destructive sm:text-2xl'
              : 'text-xl font-semibold tabular-nums sm:text-2xl'
          }
        >
          {value}
        </p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function EmptyRow({ colSpan, message }: { colSpan: number; message: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-6 text-center text-sm text-muted-foreground">
        {message}
      </td>
    </tr>
  );
}

const CHARGE_TYPE_KEYS = [
  'membership',
  'class_tuition',
  'private_lesson',
  'facility_fee',
  'one_off',
  'registration',
] as const;

const PAYMENT_METHOD_KEYS = ['cash', 'bank_transfer', 'wompi'] as const;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string | string[];
    to?: string | string[];
    groupBy?: string | string[];
  }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!hasClubWideMemberScope(ctx) || !ctx.permissions.includes('reports:view')) {
    return <ForbiddenCard />;
  }

  const [t, tb, te] = await Promise.all([
    getTranslations('Reports'),
    getTranslations('Billing'),
    getTranslations('Expenses'),
  ]);
  const sp = await searchParams;
  const today = reportTodayKey(ctx);
  const defaults = defaultMonthRange(today);
  const rawFrom = first(sp.from).trim();
  const rawTo = first(sp.to).trim();
  let from = isIsoDate(rawFrom) ? rawFrom : defaults.from;
  let to = isIsoDate(rawTo) ? rawTo : defaults.to;
  if (to < from || daysBetween(from, to) > MAX_REPORT_RANGE_DAYS) {
    from = defaults.from;
    to = defaults.to;
  }
  const groupByParam = first(sp.groupBy);
  const groupBy: ReportGroupBy = (REPORT_GROUP_BY as readonly string[]).includes(groupByParam)
    ? (groupByParam as ReportGroupBy)
    : 'month';

  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const dateLabel = (value: string) => formatDateOnly(value, locale);
  const canViewDetails =
    ctx.permissions.includes('expenses:manage') || ctx.permissions.includes('invoices:manage');

  const summary = await getFinancialSummary(ctx, { from, to });
  const details = canViewDetails
    ? await Promise.all([
        getIncomeReport(ctx, { from, to, groupBy }),
        getReceivablesReport(ctx, { asOf: today }),
        getExpensesReport(ctx, { from, to, groupBy }),
      ])
    : null;
  const [income, receivables, expenses] = details ?? [null, null, null];

  const chargeTypeLabel = (value: string) =>
    (CHARGE_TYPE_KEYS as readonly string[]).includes(value) ? tb(`chargeType.${value}`) : value;
  const paymentMethodLabel = (value: string) =>
    (PAYMENT_METHOD_KEYS as readonly string[]).includes(value)
      ? tb(`paymentMethod.${value}`)
      : value;
  const bucketLabel = (bucket: 'current' | '1_30' | '31_60' | 'over_60') =>
    bucket === 'over_60'
      ? t('bucketOver60')
      : bucket === '1_30'
        ? t('bucket1_30')
        : bucket === '31_60'
          ? t('bucket31_60')
          : t('bucketCurrent');
  const periodLabel = (period: string) => {
    if (groupBy === 'day') return isIsoDate(period) ? dateLabel(period) : period;
    if (groupBy === 'week') return t('weekOf', { date: dateLabel(period) });
    const [year, month] = period.split('-').map(Number);
    if (!year || !month) return period;
    const formatted = new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
    return formatted.charAt(0).toLocaleUpperCase(locale) + formatted.slice(1);
  };

  const exportHref = (type: string) =>
    `/api/v1/reports/export?type=${type}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${type === 'receivables' ? `&asOf=${encodeURIComponent(today)}` : ''}`;
  const summaryPdfHref = `/api/v1/reports/summary.pdf?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="min-w-0 space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,11rem)_minmax(0,11rem)_minmax(0,12rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="reports-from">{t('from')}</Label>
              <Input id="reports-from" name="from" type="date" defaultValue={from} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="reports-to">{t('to')}</Label>
              <Input id="reports-to" name="to" type="date" defaultValue={to} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="reports-group">{t('groupBy')}</Label>
              <Select id="reports-group" name="groupBy" defaultValue={groupBy}>
                <option value="day">{t('groupByDay')}</option>
                <option value="week">{t('groupByWeek')}</option>
                <option value="month">{t('groupByMonth')}</option>
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('apply')}>
                <BarChart3 className="size-4" aria-hidden="true" />
                {t('apply')}
              </SubmitButton>
            </div>
          </form>
        </CardContent>
      </Card>

      {!canViewDetails ? (
        <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed text-muted-foreground">
          {t('summaryOnlyNotice')}
        </div>
      ) : null}

      <section className="min-w-0 space-y-3" aria-labelledby="reports-summary">
        <div className="min-w-0 space-y-1">
          <h2 id="reports-summary" className="text-lg font-semibold tracking-tight">
            {t('summaryTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('summarySubtitle')}</p>
          <p className="text-xs text-muted-foreground">
            {t('summaryAsOf', { date: dateLabel(summary.asOf) })}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
          <StatCard
            icon={FileText}
            label={t('billed')}
            value={money(summary.billedCents)}
            hint={t('invoicesCount', { count: summary.invoicesCount })}
          />
          <StatCard
            icon={TrendingUp}
            label={t('collected')}
            value={money(summary.collectedCents)}
            hint={t('paymentsCountHint', { count: summary.paymentsCount })}
            tone="positive"
          />
          <StatCard
            icon={TrendingDown}
            label={t('expenses')}
            value={money(summary.expensesCents)}
            hint={t('expensesCount', { count: summary.expensesCount })}
            tone="negative"
          />
          <StatCard
            icon={Wallet}
            label={t('netCash')}
            value={money(summary.netCashCents)}
            tone={summary.netCashCents < 0 ? 'negative' : 'positive'}
          />
          <StatCard
            icon={HandCoins}
            label={t('outstanding')}
            value={money(summary.outstandingCents)}
            hint={t('openInvoices', { count: summary.openInvoicesCount })}
          />
          <StatCard
            icon={CircleDollarSign}
            label={t('overdue')}
            value={money(summary.overdueCents)}
            hint={t('overdueInvoices', { count: summary.overdueInvoicesCount })}
            tone={summary.overdueCents > 0 ? 'negative' : 'default'}
          />
        </div>
      </section>

      {income ? (
        <section className="min-w-0 space-y-4" aria-labelledby="reports-income">
          <div className="min-w-0 space-y-1">
            <h2 id="reports-income" className="text-lg font-semibold tracking-tight">
              {t('incomeTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('incomeDescription')}</p>
          </div>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-base">{t('byPeriod')}</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <div
                tabIndex={0}
                role="region"
                aria-label={t('byPeriod')}
                className="w-full overflow-x-auto"
              >
                <table
                  data-testid="report-income-by-period"
                  className="w-full min-w-[34rem] text-sm"
                >
                  <thead>
                    <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('period')}
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">
                        {t('billedCol')}
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">
                        {t('collectedCol')}
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        {t('differenceCol')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {income.series.length === 0 ? (
                      <EmptyRow colSpan={4} message={t('noData')} />
                    ) : (
                      income.series.map((row) => (
                        <tr key={row.period} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5 pr-3 font-medium">{periodLabel(row.period)}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {money(row.billedCents)}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {money(row.collectedCents)}
                          </td>
                          <td
                            className={
                              row.billedCents - row.collectedCents > 0
                                ? 'py-2.5 text-right tabular-nums text-destructive'
                                : 'py-2.5 text-right tabular-nums'
                            }
                          >
                            {money(row.billedCents - row.collectedCents)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="text-base">{t('byChargeType')}</CardTitle>
              </CardHeader>
              <CardContent className="min-w-0">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={t('byChargeType')}
                  className="w-full overflow-x-auto"
                >
                  <table
                    data-testid="report-income-by-charge-type"
                    className="w-full min-w-[20rem] text-sm"
                  >
                    <thead>
                      <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                        <th scope="col" className="py-2 pr-3 font-medium">
                          {t('chargeType')}
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">
                          {t('lines')}
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          {t('billedCol')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {income.byChargeType.length === 0 ? (
                        <EmptyRow colSpan={3} message={t('noData')} />
                      ) : (
                        income.byChargeType.map((row) => (
                          <tr key={row.type} className="border-b border-border/60 last:border-0">
                            <td className="py-2.5 pr-3 font-medium break-words">
                              {chargeTypeLabel(row.type)}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">
                              {row.linesCount}
                            </td>
                            <td className="py-2.5 text-right tabular-nums">
                              {money(row.billedCents)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="text-base">{t('byMethod')}</CardTitle>
              </CardHeader>
              <CardContent className="min-w-0">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={t('byMethod')}
                  className="w-full overflow-x-auto"
                >
                  <table
                    data-testid="report-income-by-method"
                    className="w-full min-w-[20rem] text-sm"
                  >
                    <thead>
                      <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                        <th scope="col" className="py-2 pr-3 font-medium">
                          {t('method')}
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">
                          {t('paymentsCount')}
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          {t('collectedCol')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {income.byPaymentMethod.length === 0 ? (
                        <EmptyRow colSpan={3} message={t('noData')} />
                      ) : (
                        income.byPaymentMethod.map((row) => (
                          <tr key={row.method} className="border-b border-border/60 last:border-0">
                            <td className="py-2.5 pr-3 font-medium break-words">
                              {paymentMethodLabel(row.method)}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">
                              {row.paymentsCount}
                            </td>
                            <td className="py-2.5 text-right tabular-nums">
                              {money(row.collectedCents)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      ) : null}

      {receivables ? (
        <section className="min-w-0 space-y-4" aria-labelledby="reports-receivables">
          <div className="min-w-0 space-y-1">
            <h2 id="reports-receivables" className="text-lg font-semibold tracking-tight">
              {t('receivablesTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t('receivablesDescription', { date: dateLabel(receivables.asOf) })}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            {(['current', '1_30', '31_60', 'over_60'] as const).map((bucket) => (
              <Card key={bucket} className="min-w-0">
                <CardContent className="space-y-1 p-4">
                  <p className="text-sm text-muted-foreground">{bucketLabel(bucket)}</p>
                  <p className="text-lg font-semibold tabular-nums sm:text-xl">
                    {money(receivables.buckets[bucket].amountCents)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('bucketInvoices', { count: receivables.buckets[bucket].count })}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-base">{t('receivablesList')}</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <div
                tabIndex={0}
                role="region"
                aria-label={t('receivablesList')}
                className="w-full overflow-x-auto"
              >
                <table
                  data-testid="report-receivables-list"
                  className="w-full min-w-[46rem] text-sm"
                >
                  <thead>
                    <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('invoice')}
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('member')}
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('dueDate')}
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">
                        {t('daysOverdue')}
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('bucket')}
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        {t('balance')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {receivables.items.length === 0 ? (
                      <EmptyRow colSpan={6} message={t('noReceivables')} />
                    ) : (
                      receivables.items.map((item) => (
                        <tr
                          key={item.invoiceId}
                          className="border-b border-border/60 last:border-0"
                        >
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/invoices/${item.invoiceId}`}
                              className="font-medium text-primary underline-offset-4 hover:underline"
                            >
                              {item.number}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3 break-words">{item.memberName}</td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {dateLabel(item.dueDate)}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {item.daysOverdue}
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {bucketLabel(item.bucket)}
                          </td>
                          <td className="py-2.5 text-right font-medium tabular-nums">
                            {money(item.balanceCents)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}

      {expenses ? (
        <section className="min-w-0 space-y-4" aria-labelledby="reports-expenses">
          <div className="min-w-0 space-y-1">
            <h2 id="reports-expenses" className="text-lg font-semibold tracking-tight">
              {t('expensesTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('expensesDescription')}</p>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="text-base">{t('expensesByCategory')}</CardTitle>
              </CardHeader>
              <CardContent className="min-w-0">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={t('expensesByCategory')}
                  className="w-full overflow-x-auto"
                >
                  <table
                    data-testid="report-expenses-by-category"
                    className="w-full min-w-[20rem] text-sm"
                  >
                    <thead>
                      <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                        <th scope="col" className="py-2 pr-3 font-medium">
                          {t('category')}
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">
                          {t('lines')}
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          {t('amount')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.byCategory.length === 0 ? (
                        <EmptyRow colSpan={3} message={t('noData')} />
                      ) : (
                        expenses.byCategory.map((row) => (
                          <tr
                            key={row.category}
                            className="border-b border-border/60 last:border-0"
                          >
                            <td className="py-2.5 pr-3 font-medium break-words">
                              {te(`categories.${row.category}`)}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">{row.count}</td>
                            <td className="py-2.5 text-right tabular-nums">
                              {money(row.amountCents)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="text-base">{t('expensesByMethod')}</CardTitle>
              </CardHeader>
              <CardContent className="min-w-0">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={t('expensesByMethod')}
                  className="w-full overflow-x-auto"
                >
                  <table
                    data-testid="report-expenses-by-method"
                    className="w-full min-w-[20rem] text-sm"
                  >
                    <thead>
                      <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                        <th scope="col" className="py-2 pr-3 font-medium">
                          {t('method')}
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">
                          {t('lines')}
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          {t('amount')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.byMethod.length === 0 ? (
                        <EmptyRow colSpan={3} message={t('noData')} />
                      ) : (
                        expenses.byMethod.map((row) => (
                          <tr key={row.method} className="border-b border-border/60 last:border-0">
                            <td className="py-2.5 pr-3 font-medium break-words">
                              {te(`methods.${row.method}`)}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">{row.count}</td>
                            <td className="py-2.5 text-right tabular-nums">
                              {money(row.amountCents)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {expenses.count > 0 ? (
                      <tfoot>
                        <tr>
                          <td className="pt-3 pr-3 font-semibold">{t('total')}</td>
                          <td className="pt-3 pr-3 text-right font-semibold tabular-nums">
                            {expenses.count}
                          </td>
                          <td className="pt-3 text-right font-semibold tabular-nums">
                            {money(expenses.totalCents)}
                          </td>
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      ) : null}

      {canViewDetails ? (
        <section className="min-w-0 space-y-3" aria-labelledby="reports-exports">
          <div className="min-w-0 space-y-1">
            <h2 id="reports-exports" className="text-lg font-semibold tracking-tight">
              {t('exportsTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('exportsDescription')}</p>
          </div>
          <Card className="min-w-0">
            <CardContent className="flex flex-wrap gap-2 p-4 sm:p-5">
              <a href={exportHref('invoices')} className={buttonVariants({ variant: 'outline' })}>
                <Download className="size-4" aria-hidden="true" />
                {t('exportInvoicesCsv')}
              </a>
              <a href={exportHref('payments')} className={buttonVariants({ variant: 'outline' })}>
                <Download className="size-4" aria-hidden="true" />
                {t('exportPaymentsCsv')}
              </a>
              <a href={exportHref('expenses')} className={buttonVariants({ variant: 'outline' })}>
                <Download className="size-4" aria-hidden="true" />
                {t('exportExpensesCsv')}
              </a>
              <a
                href={exportHref('receivables')}
                className={buttonVariants({ variant: 'outline' })}
              >
                <Download className="size-4" aria-hidden="true" />
                {t('exportReceivablesCsv')}
              </a>
              <a
                href={summaryPdfHref}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: 'default' })}
              >
                <FileDown className="size-4" aria-hidden="true" />
                {t('exportSummaryPdf')}
              </a>
            </CardContent>
          </Card>
          <div className="flex flex-wrap gap-2">
            <Link href="/expenses" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <ReceiptText className="size-4" aria-hidden="true" />
              {t('viewExpenses')}
            </Link>
            <Link href="/payments" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              {t('viewPayments')}
            </Link>
            <Link href="/invoices" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              {t('viewInvoices')}
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
