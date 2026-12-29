import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CalendarClock, History } from 'lucide-react';
import { ForbiddenError } from '@/lib/errors';
import { getDateKeyInTimeZone, formatDateTimeInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { isValidDateOnly } from '@/lib/validation';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getBillingPreview, listBillingRuns } from '@/modules/finance/billing';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { RunBillingForm, SyncStatusesForm } from '@/components/billing/billing-actions';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { Link } from '@/i18n/navigation';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('BillingPage');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ asOfDate?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('invoices:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, tb, sp] = await Promise.all([
    getTranslations('BillingPage'),
    getTranslations('Billing'),
    searchParams,
  ]);
  const today = getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
  const requestedDate = first(sp.asOfDate);
  const asOfDate = isValidDateOnly(requestedDate) ? requestedDate : today;

  const [preview, runs] = await Promise.all([
    getBillingPreview(ctx, { asOfDate }),
    listBillingRuns(ctx, 10),
  ]);
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <CalendarClock className="size-4" aria-hidden="true" />
            </span>
            {t('previewTitle')}
          </CardTitle>
          <CardDescription>{t('asOfDateHelp')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,14rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="billing-as-of">{t('asOfDateLabel')}</Label>
              <Input id="billing-as-of" name="asOfDate" type="date" defaultValue={asOfDate} />
            </div>
            <SubmitButton variant="outline" pendingChildren={t('previewButton')}>
              {t('previewButton')}
            </SubmitButton>
          </form>

          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
              <dt className="text-xs text-muted-foreground">{t('dueSubscriptions')}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {preview.dueSubscriptions}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
              <dt className="text-xs text-muted-foreground">{t('estimatedTotal')}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {money(preview.estimatedTotalCents)}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
              <dt className="text-xs text-muted-foreground">{t('openCharges')}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {preview.openChargesDueCount}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
              <dt className="text-xs text-muted-foreground">{t('overdueInvoices')}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {preview.overdueInvoicesCount}
              </dd>
            </div>
          </dl>

          <div className="min-w-0 space-y-3">
            <h2 className="text-sm font-semibold">{t('dueListTitle')}</h2>
            {preview.subscriptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noDue')}</p>
            ) : (
              <ul className="space-y-2">
                {preview.subscriptions.map((item) => (
                  <li
                    key={item.subscriptionId}
                    className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium break-words">
                        {item.memberName} · {item.planName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tb(`billingPeriod.${item.period}`)} · {t('columns.periods')}:{' '}
                        {item.periodsDue} · {t('columns.nextDate')}: {date(item.nextInvoiceDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {item.willExpire ? (
                        <Badge variant="outline">{t('willExpire')}</Badge>
                      ) : (
                        <span className="text-sm font-semibold tabular-nums">
                          {money(item.estimatedCents)}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-col gap-4 border-t border-border pt-5 sm:flex-row sm:items-start sm:justify-between">
            <RunBillingForm asOfDate={asOfDate} />
            <SyncStatusesForm asOfDate={asOfDate} />
          </div>
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <History className="size-4" aria-hidden="true" />
            </span>
            {t('runsTitle')}
          </CardTitle>
          <CardDescription>{t('runHelp')}</CardDescription>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noRuns')}</p>
          ) : (
            <ul className="space-y-3">
              {runs.map((run) => (
                <li
                  key={run.id}
                  className="min-w-0 space-y-2 rounded-lg border border-border p-3.5"
                >
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">
                          {formatDateTimeInTimeZone(run.createdAt, timezone, locale)}
                        </span>
                        <Badge variant={run.status === 'completed' ? 'success' : 'destructive'}>
                          {run.status === 'completed' ? t('runCompleted') : t('runFailed')}
                        </Badge>
                        <Badge variant="outline">
                          {run.trigger === 'manual' ? t('triggerManual') : t('triggerScheduled')}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('runColumns.asOfDate')}: {date(run.asOfDate)} ·{' '}
                        {t('runColumns.triggeredBy')}: {run.triggeredByName ?? tb('systemUser')}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:justify-end">
                      <span>
                        {t('runColumns.invoices')}: <strong>{run.invoicesCreatedCount}</strong>
                      </span>
                      <span>
                        {t('runColumns.skipped')}: <strong>{run.skippedCount}</strong>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {money(run.totalBilledCents)}
                      </span>
                    </div>
                  </div>
                  {run.status === 'failed' && run.errorMessage ? (
                    <p className="text-xs break-words text-destructive">
                      {t('errorLabel')}: {run.errorMessage}
                    </p>
                  ) : null}
                  {run.result && run.result.invoicesCreated.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {run.result.invoicesCreated.map((created) => (
                        <Link
                          key={created.invoiceId}
                          href={`/invoices/${created.invoiceId}`}
                          className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        >
                          {created.number} · {money(created.totalCents)}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
