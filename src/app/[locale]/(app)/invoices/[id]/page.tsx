import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, FileDown, Printer, Send, Wallet } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getInvoice } from '@/modules/finance/invoices';
import { isPaymentGatewayConfigured } from '@/modules/finance/gateways';
import { issueInvoiceAction } from '@/modules/finance/actions';
import { PayOnlineButton } from '@/components/billing/pay-online-button';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { ConfirmPaymentButton } from '@/components/billing/payment-actions';
import {
  RecordPaymentDialog,
  VoidInvoiceDialog,
  VoidPaymentDialog,
} from '@/components/billing/payment-dialogs';
import { InvoiceStatusBadge, PaymentStatusBadge } from '@/components/billing/status-badges';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('InvoiceDetail');
  return { title: t('metaTitle') };
}

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [t, tb, detail] = await Promise.all([
    getTranslations('InvoiceDetail'),
    getTranslations('Billing'),
    params,
  ]);
  if (!ctx.permissions.includes('invoices:view')) return <ForbiddenCard />;

  let invoice;
  try {
    invoice = await getInvoice(ctx, detail.id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('notFoundTitle')}
          description={t('notFoundDescription')}
          backHref="/invoices"
          backLabel={t('backToInvoices')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);
  const clubWide = hasClubWideMemberScope(ctx);
  const canManage = clubWide && ctx.permissions.includes('invoices:manage');
  const canRecord = clubWide && ctx.permissions.includes('payments:record');
  const canReconcile = clubWide && ctx.permissions.includes('payments:reconcile');
  const canViewMember = clubWide && ctx.permissions.includes('members:view');
  const canPayOnline = ctx.permissions.includes('invoices:pay');
  const isVoid = invoice.status === 'void';
  const isDraft = invoice.status === 'draft';
  const payable =
    canPayOnline &&
    (invoice.status === 'issued' ||
      invoice.status === 'partially_paid' ||
      invoice.status === 'overdue') &&
    invoice.balanceCents > 0;
  const gatewayConfigured = payable ? isPaymentGatewayConfigured() : false;

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <div className="space-y-4">
        <Link
          href="/invoices"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToInvoices')}
        </Link>

        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
                {t('heading', { number: invoice.number })}
              </h1>
              <span data-testid="invoice-status">
                <InvoiceStatusBadge status={invoice.status} />
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {t('member')}:{' '}
              {canViewMember ? (
                <Link
                  href={`/members/${invoice.member.id}?tab=billing`}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {invoice.member.fullName}
                </Link>
              ) : (
                <span className="font-medium text-foreground">{invoice.member.fullName}</span>
              )}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link
                href={`/invoices/${invoice.id}/print`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <Printer className="size-4" aria-hidden="true" />
                {t('print')}
              </Link>
              <a
                href={`/api/documents/invoices/${invoice.id}`}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <FileDown className="size-4" aria-hidden="true" />
                {t('pdf')}
              </a>
              {isDraft && canManage ? (
                <form action={issueInvoiceAction}>
                  <input type="hidden" name="invoiceId" value={invoice.id} />
                  <SubmitButton size="sm" pendingChildren={t('issuing')}>
                    <Send className="size-4" aria-hidden="true" />
                    {t('issueInvoice')}
                  </SubmitButton>
                </form>
              ) : null}
              {!isVoid && canManage ? <VoidInvoiceDialog invoiceId={invoice.id} /> : null}
              {!isDraft && !isVoid && canRecord ? (
                <RecordPaymentDialog
                  invoiceId={invoice.id}
                  defaultAmountCents={invoice.balanceCents}
                  currency={currency}
                  triggerLabel={t('registerPayment')}
                />
              ) : null}
            </div>
            {payable ? (
              gatewayConfigured ? (
                <div className="pt-1">
                  <PayOnlineButton invoiceId={invoice.id} label={t('payOnline')} />
                </div>
              ) : (
                <div className="space-y-1.5 pt-1">
                  <button
                    type="button"
                    disabled
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    <Wallet className="size-4" aria-hidden="true" />
                    {t('payOnline')}
                  </button>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t('payOnlineDisabled')}
                  </p>
                </div>
              )
            ) : null}
          </div>
        </header>
      </div>

      {isDraft ? (
        <Alert>
          <AlertDescription>{t('draftNotice')}</AlertDescription>
        </Alert>
      ) : null}
      {isVoid ? (
        <Alert variant="destructive">
          <AlertTitle>{t('voidNotice')}</AlertTitle>
          {invoice.voidReason ? (
            <AlertDescription>
              {t('voidReasonLabel')}: {invoice.voidReason}
            </AlertDescription>
          ) : null}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{t('linesTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="divide-y divide-border">
              {invoice.lines.map((line) => (
                <li key={line.id} className="flex min-w-0 flex-col gap-1 py-3 first:pt-0">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <p className="min-w-0 text-sm font-medium break-words">{line.description}</p>
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                      {money(line.lineTotalCents)}
                    </p>
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {line.quantity} × {money(line.unitAmountCents)}
                    {line.discountCents > 0
                      ? ` · ${t('discount')}: - ${money(line.discountCents)}`
                      : ''}
                  </p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{t('metaTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t('issueDate')}</dt>
                  <dd className="font-medium">{date(invoice.issueDate)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t('dueDate')}</dt>
                  <dd className="font-medium">{date(invoice.dueDate)}</dd>
                </div>
              </dl>
              <div className="h-px bg-border" aria-hidden="true" />
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t('subtotal')}</dt>
                  <dd className="tabular-nums">{money(invoice.subtotalCents)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t('discount')}</dt>
                  <dd className="tabular-nums">- {money(invoice.discountCents)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                  <dt className="font-medium">{t('total')}</dt>
                  <dd className="text-base font-semibold tabular-nums" data-testid="invoice-total">
                    {money(invoice.totalCents)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t('paid')}</dt>
                  <dd className="tabular-nums">{money(invoice.amountPaidCents)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2">
                  <dt className="font-medium">{t('balance')}</dt>
                  <dd
                    className="text-base font-semibold tabular-nums"
                    data-testid="invoice-balance"
                  >
                    {money(invoice.balanceCents)}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{t('paymentsTitle')}</CardTitle>
              <CardDescription>{t('allocated')}</CardDescription>
            </CardHeader>
            <CardContent>
              {invoice.payments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noPayments')}</p>
              ) : (
                <ul className="space-y-3">
                  {invoice.payments.map((payment) => (
                    <li
                      key={payment.id}
                      className="min-w-0 space-y-2 rounded-lg border border-border p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium">
                          {payment.receiptNumber ?? t('receiptPending')}
                        </span>
                        <PaymentStatusBadge status={payment.status} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {tb(`paymentMethod.${payment.method}`)} ·{' '}
                        {formatDateTimeInTimeZone(
                          payment.paidAt ?? payment.createdAt,
                          timezone,
                          locale,
                        )}
                      </p>
                      <div className="space-y-0.5 text-sm">
                        <p className="flex justify-between gap-2">
                          <span className="text-muted-foreground">{t('total')}</span>
                          <span className="font-medium tabular-nums">
                            {money(payment.amountCents)}
                          </span>
                        </p>
                        <p className="flex justify-between gap-2">
                          <span className="text-muted-foreground">{t('allocated')}</span>
                          <span className="tabular-nums">{money(payment.allocatedCents)}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {payment.receiptNumber ? (
                          <>
                            <Link
                              href={`/payments/${payment.id}/receipt`}
                              className={buttonVariants({ variant: 'outline', size: 'sm' })}
                            >
                              {t('receipt')}
                            </Link>
                            <a
                              href={`/api/documents/payments/${payment.id}/receipt`}
                              target="_blank"
                              rel="noreferrer"
                              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                            >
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
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
