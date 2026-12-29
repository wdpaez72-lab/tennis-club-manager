import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, FileDown, ReceiptText, Webhook } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getPaymentGateway } from '@/modules/finance/gateways';
import {
  listPaymentWebhookEvents,
  listWompiTransactions,
  type WompiTransactionStatus,
} from '@/modules/finance/wompi';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { WompiTransactionActionForm } from '@/components/billing/wompi-actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('WompiStaff');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

const STATUSES: WompiTransactionStatus[] = [
  'created',
  'pending',
  'approved',
  'declined',
  'voided',
  'error',
];

export default async function WompiStaffPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[]; page?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (
    !hasClubWideMemberScope(ctx) ||
    !ctx.permissions.includes('payments:reconcile') ||
    !ctx.permissions.includes('invoices:view')
  ) {
    return <ForbiddenCard />;
  }

  const [t, tb, sp] = await Promise.all([
    getTranslations('WompiStaff'),
    getTranslations('Billing'),
    searchParams,
  ]);
  const statusParam = first(sp.status);
  const status = (STATUSES as string[]).includes(statusParam)
    ? (statusParam as WompiTransactionStatus)
    : undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const [result, events] = await Promise.all([
    listWompiTransactions(ctx, { status }, { page, pageSize: 20 }),
    listPaymentWebhookEvents(ctx, 12),
  ]);
  const gateway = getPaymentGateway();
  const gatewayLabel =
    gateway.provider === 'wompi'
      ? t('gatewayWompi')
      : gateway.provider === 'mock'
        ? t('gatewayMock')
        : t('gatewayDisabled');
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const dateTime = (value: Date | null) =>
    value ? formatDateTimeInTimeZone(value, timezone, locale) : '—';
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/payments/wompi?${query}` : '/payments/wompi';
  };

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <div className="space-y-3">
        <Link
          href="/payments"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToPayments')}
        </Link>
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t('subtitle')}
            </p>
          </div>
          <Badge variant={gateway.configured ? 'success' : 'outline'} className="w-fit shrink-0">
            {t('gatewayLabel')}: {gatewayLabel}
          </Badge>
        </header>
      </div>

      {!gateway.configured ? (
        <Alert>
          <AlertDescription>{t('disabledNotice')}</AlertDescription>
        </Alert>
      ) : null}

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,14rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="wompi-status">{t('statusFilter')}</Label>
              <Select id="wompi-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                {STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {tb(`wompiStatus.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {status ? (
                <Link href="/payments/wompi" className={buttonVariants({ variant: 'ghost' })}>
                  {t('clearFilters')}
                </Link>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      {result.items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="text-base font-semibold">{t('emptyTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('emptyDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-3">
            {result.items.map((transaction) => {
              const needsReview = transaction.status === 'approved' && !transaction.paymentId;
              const canRetry =
                (transaction.status === 'created' || transaction.status === 'pending') &&
                Boolean(transaction.wompiTransactionId);
              const variant =
                transaction.status === 'approved'
                  ? 'success'
                  : transaction.status === 'declined' || transaction.status === 'error'
                    ? 'destructive'
                    : transaction.status === 'voided'
                      ? 'outline'
                      : 'accent';
              return (
                <li key={transaction.id}>
                  <Card className="min-w-0">
                    <CardContent className="space-y-4 p-4 sm:p-5">
                      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold break-all">
                              {transaction.reference}
                            </span>
                            <Badge variant={variant}>
                              {tb(`wompiStatus.${transaction.status}`)}
                            </Badge>
                            {needsReview ? (
                              <Badge variant="destructive">{t('needsReview')}</Badge>
                            ) : null}
                          </div>
                          <p className="text-sm break-words text-muted-foreground">
                            {transaction.memberName} ·{' '}
                            <Link
                              href={`/invoices/${transaction.invoiceId}`}
                              className="text-primary underline-offset-4 hover:underline"
                            >
                              {transaction.invoiceNumber}
                            </Link>
                          </p>
                          <p className="text-xs break-all text-muted-foreground">
                            {t('columns.gatewayId')}: {transaction.wompiTransactionId ?? '—'}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t('columns.createdAt')}: {dateTime(transaction.createdAt)} ·{' '}
                            {t('columns.processedAt')}: {dateTime(transaction.processedAt)}
                          </p>
                          {transaction.statusMessage ? (
                            <p className="text-xs leading-relaxed break-words text-muted-foreground">
                              {t('columns.message')}: {transaction.statusMessage}
                            </p>
                          ) : null}
                        </div>
                        <div className="shrink-0 sm:text-right">
                          <p className="text-base font-semibold tabular-nums">
                            {money(transaction.amountCents)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {transaction.receiptNumber ?? ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-start gap-2">
                        {needsReview ? (
                          <WompiTransactionActionForm
                            transactionId={transaction.id}
                            mode="resolve"
                          />
                        ) : null}
                        {canRetry && gateway.configured ? (
                          <WompiTransactionActionForm transactionId={transaction.id} mode="retry" />
                        ) : null}
                        {canRetry && !gateway.configured ? (
                          <p className="text-xs text-muted-foreground">{t('disabledAction')}</p>
                        ) : null}
                        {transaction.paymentId && transaction.receiptNumber ? (
                          <>
                            <Link
                              href={`/payments/${transaction.paymentId}/receipt`}
                              className={buttonVariants({ variant: 'outline', size: 'sm' })}
                            >
                              <ReceiptText className="size-4" aria-hidden="true" />
                              {t('viewReceipt')}
                            </Link>
                            <a
                              href={`/api/documents/payments/${transaction.paymentId}/receipt`}
                              target="_blank"
                              rel="noreferrer"
                              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                            >
                              <FileDown className="size-4" aria-hidden="true" />
                              {t('pdf')}
                            </a>
                          </>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
          {totalPages > 1 ? (
            <nav className="flex items-center justify-between gap-2" aria-label="Paginación">
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {t('previousPage')}
                </Link>
              ) : (
                <span />
              )}
              <span className="text-sm text-muted-foreground">
                {t('pageInfo', { page: result.page, pages: totalPages })}
              </span>
              {page < totalPages ? (
                <Link
                  href={pageHref(page + 1)}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {t('nextPage')}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </div>
      )}

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <Webhook className="size-4" aria-hidden="true" />
            </span>
            {t('eventsTitle')}
          </CardTitle>
          <CardDescription>{t('eventsDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noEvents')}</p>
          ) : (
            <ul className="space-y-2">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="min-w-0 space-y-1 rounded-lg border border-border p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={event.signatureValid ? 'success' : 'destructive'}>
                      {event.signatureValid ? t('signatureValid') : t('signatureInvalid')}
                    </Badge>
                    <span className="font-medium text-foreground">
                      {event.processingResult ?? '—'}
                    </span>
                    <span className="text-muted-foreground">
                      {dateTime(event.receivedAt)} · {event.provider}
                    </span>
                  </div>
                  <p className="break-all text-muted-foreground">
                    {t('eventColumns.eventId')}: {event.eventId}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
