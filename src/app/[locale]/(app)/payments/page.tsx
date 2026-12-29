import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { FileDown, ReceiptText, Wallet } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listPayments } from '@/modules/finance/payments';
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '@/modules/finance/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { ConfirmPaymentButton } from '@/components/billing/payment-actions';
import { VoidPaymentDialog } from '@/components/billing/payment-dialogs';
import { PaymentStatusBadge } from '@/components/billing/status-badges';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Payments');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    method?: string | string[];
    q?: string | string[];
    memberId?: string | string[];
    invoiceId?: string | string[];
    page?: string | string[];
  }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('invoices:view')) return <ForbiddenCard />;

  const [t, tb] = await Promise.all([getTranslations('Payments'), getTranslations('Billing')]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const statusParam = first(sp.status);
  const status = (PAYMENT_STATUSES as readonly string[]).includes(statusParam)
    ? (statusParam as (typeof PAYMENT_STATUSES)[number])
    : undefined;
  const methodParam = first(sp.method);
  const method = (PAYMENT_METHODS as readonly string[]).includes(methodParam)
    ? (methodParam as (typeof PAYMENT_METHODS)[number])
    : undefined;
  const memberId = first(sp.memberId).trim() || undefined;
  const invoiceId = first(sp.invoiceId).trim() || undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const clubWide = hasClubWideMemberScope(ctx);

  const result = await listPayments(
    ctx,
    { q: q || undefined, status, method, memberId, invoiceId },
    { page, pageSize: 20 },
  );
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canReconcile = clubWide && ctx.permissions.includes('payments:reconcile');
  const hasFilters = Boolean(q || status || method || memberId || invoiceId);

  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status) params.set('status', status);
    if (method) params.set('method', method);
    if (memberId) params.set('memberId', memberId);
    if (invoiceId) params.set('invoiceId', invoiceId);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/payments?${query}` : '/payments';
  };

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {clubWide ? t('title') : t('titleOwn')}
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {clubWide ? t('subtitle') : t('subtitleOwn')}
          </p>
        </div>
        {canReconcile ? (
          <Link
            href="/payments/wompi"
            className={buttonVariants({ variant: 'outline', className: 'w-fit shrink-0' })}
          >
            <Wallet className="size-4" aria-hidden="true" />
            {t('wompiLink')}
          </Link>
        ) : null}
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_minmax(0,11rem)_auto]"
          >
            {memberId ? <input type="hidden" name="memberId" value={memberId} /> : null}
            {invoiceId ? <input type="hidden" name="invoiceId" value={invoiceId} /> : null}
            <div className="min-w-0 space-y-2">
              <Label htmlFor="payments-q">{t('searchLabel')}</Label>
              <Input
                id="payments-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="payments-status">{t('statusLabel')}</Label>
              <Select id="payments-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                {PAYMENT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {tb(`paymentStatus.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="payments-method">{t('methodLabel')}</Label>
              <Select id="payments-method" name="method" defaultValue={method ?? ''}>
                <option value="">{t('allMethods')}</option>
                {PAYMENT_METHODS.map((value) => (
                  <option key={value} value={value}>
                    {tb(`paymentMethod.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {hasFilters ? (
                <Link href="/payments" className={buttonVariants({ variant: 'ghost' })}>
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
            <ReceiptText className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-base font-semibold">{t('emptyTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {clubWide ? t('emptyDescription') : t('emptyOwn')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((payment) => (
              <li key={payment.id}>
                <Card className="min-w-0">
                  <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">
                            {payment.receiptNumber ?? t('receiptPending')}
                          </span>
                          <PaymentStatusBadge status={payment.status} />
                        </div>
                        {clubWide ? (
                          <p className="text-sm break-words text-muted-foreground">
                            {payment.memberName}
                          </p>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {tb(`paymentMethod.${payment.method}`)} ·{' '}
                          {formatDateTimeInTimeZone(
                            payment.paidAt ?? payment.createdAt,
                            timezone,
                            locale,
                          )}
                          {payment.reference ? ` · ${payment.reference}` : ''}
                        </p>
                        {payment.creditCents > 0 ? (
                          <p className="text-xs font-medium text-primary">
                            {t('creditLabel', { amount: money(payment.creditCents) })}
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0 sm:text-right">
                        <p className="text-base font-semibold tabular-nums">
                          {money(payment.amountCents)}
                        </p>
                        {payment.invoiceId && payment.invoiceNumber ? (
                          <Link
                            href={`/invoices/${payment.invoiceId}`}
                            className="text-xs text-primary underline-offset-4 hover:underline"
                          >
                            {t('viewInvoice')} {payment.invoiceNumber}
                          </Link>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {payment.receiptNumber ? (
                        <>
                          <Link
                            href={`/payments/${payment.id}/receipt`}
                            aria-label={t('viewReceiptAria', {
                              receipt: payment.receiptNumber,
                            })}
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            {t('viewReceipt')}
                          </Link>
                          <a
                            href={`/api/documents/payments/${payment.id}/receipt`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={t('pdfAria', { receipt: payment.receiptNumber })}
                            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                          >
                            <FileDown className="size-4" aria-hidden="true" />
                            {t('pdf')}
                          </a>
                        </>
                      ) : null}
                      {payment.status === 'pending' && canReconcile ? (
                        <>
                          <ConfirmPaymentButton paymentId={payment.id} />
                          <VoidPaymentDialog paymentId={payment.id} reasonRequired={false} />
                        </>
                      ) : null}
                      {payment.status === 'confirmed' && canReconcile ? (
                        <VoidPaymentDialog paymentId={payment.id} reasonRequired />
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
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
    </div>
  );
}
