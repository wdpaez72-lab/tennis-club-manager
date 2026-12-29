import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileDown,
  ReceiptText,
  RefreshCcw,
  XCircle,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getWompiReturnStatus } from '@/modules/finance/wompi';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('WompiResult');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function PaymentResultPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string | string[]; id?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [t, tb, sp] = await Promise.all([
    getTranslations('WompiResult'),
    getTranslations('Billing'),
    searchParams,
  ]);
  const reference = first(sp.reference).trim();
  const transactionId = first(sp.id).trim() || null;

  if (!reference) {
    return (
      <div className="min-w-0 space-y-6">
        <header className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        </header>
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-8">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-secondary text-primary">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <p className="text-base font-semibold">{t('noReferenceTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('noReferenceDescription')}
            </p>
            <Link href="/invoices" className={buttonVariants({ variant: 'outline' })}>
              {t('viewInvoices')}
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  let data;
  try {
    data = await getWompiReturnStatus(ctx, reference, transactionId);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('notFoundTitle')}
          description={t('notFoundDescription')}
          backHref="/invoices"
          backLabel={t('viewInvoices')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { transaction } = data;
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const status = transaction.status;
  const appearance =
    status === 'approved'
      ? {
          Icon: CheckCircle2,
          tone: 'text-primary',
          title: t('approvedTitle'),
          description: t('approvedDescription'),
        }
      : status === 'declined'
        ? {
            Icon: XCircle,
            tone: 'text-destructive',
            title: t('declinedTitle'),
            description: t('declinedDescription'),
          }
        : status === 'voided'
          ? {
              Icon: XCircle,
              tone: 'text-muted-foreground',
              title: t('voidedTitle'),
              description: t('voidedDescription'),
            }
          : status === 'error'
            ? {
                Icon: AlertTriangle,
                tone: 'text-destructive',
                title: t('errorTitle'),
                description: t('errorDescription'),
              }
            : status === 'pending' || status === 'created'
              ? {
                  Icon: Clock,
                  tone: 'text-primary',
                  title: t('pendingTitle'),
                  description: t('pendingDescription'),
                }
              : {
                  Icon: Clock,
                  tone: 'text-muted-foreground',
                  title: t('pendingTitle'),
                  description: t('pendingDescription'),
                };
  const { Icon } = appearance;
  const statusVariant =
    status === 'approved'
      ? 'success'
      : status === 'declined' || status === 'error'
        ? 'destructive'
        : status === 'voided'
          ? 'outline'
          : 'accent';
  const pending = status === 'created' || status === 'pending';
  const refreshHref = `/payments/result?reference=${encodeURIComponent(reference)}${transactionId ? `&id=${encodeURIComponent(transactionId)}` : ''}`;

  return (
    <div className="mx-auto min-w-0 max-w-2xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
      </header>

      <Card className="min-w-0">
        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="flex min-w-0 items-start gap-3">
            <Icon className={`mt-0.5 size-8 shrink-0 ${appearance.tone}`} aria-hidden="true" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-lg font-semibold break-words">{appearance.title}</p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {appearance.description}
              </p>
              <Badge variant={statusVariant} data-testid="wompi-status">
                {tb(`wompiStatus.${status}`)}
              </Badge>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0 rounded-lg bg-muted/30 p-3">
              <dt className="text-xs text-muted-foreground">{t('amountLabel')}</dt>
              <dd className="font-semibold tabular-nums">{money(transaction.amountCents)}</dd>
            </div>
            <div className="min-w-0 rounded-lg bg-muted/30 p-3">
              <dt className="text-xs text-muted-foreground">{t('invoiceLabel')}</dt>
              <dd className="font-semibold">
                <Link
                  href={`/invoices/${data.invoiceId}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {data.invoiceNumber}
                </Link>
              </dd>
            </div>
            <div className="min-w-0 rounded-lg bg-muted/30 p-3 sm:col-span-2">
              <dt className="text-xs text-muted-foreground">{t('referenceLabel')}</dt>
              <dd className="text-xs font-medium break-all">{transaction.reference}</dd>
            </div>
            {data.receiptNumber ? (
              <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                <dt className="text-xs text-muted-foreground">{t('receiptLabel')}</dt>
                <dd className="font-semibold">{data.receiptNumber}</dd>
              </div>
            ) : null}
            <div className="min-w-0 rounded-lg bg-muted/30 p-3">
              <dt className="text-xs text-muted-foreground">{t('statusLabel')}</dt>
              <dd className="text-xs font-medium">
                {formatDateTimeInTimeZone(transaction.createdAt, timezone, locale)}
              </dd>
            </div>
          </dl>

          {!data.gatewayConfigured ? (
            <Alert>
              <AlertDescription>{t('gatewayDisabledNote')}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {status === 'approved' && transaction.paymentId ? (
              <>
                <Link
                  href={`/payments/${transaction.paymentId}/receipt`}
                  className={buttonVariants({ size: 'sm' })}
                >
                  <ReceiptText className="size-4" aria-hidden="true" />
                  {t('viewReceipt')}
                </Link>
                <a
                  href={`/api/documents/payments/${transaction.paymentId}/receipt`}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <FileDown className="size-4" aria-hidden="true" />
                  {t('pdf')}
                </a>
              </>
            ) : null}
            {pending ? (
              <Link
                href={refreshHref}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <RefreshCcw className="size-4" aria-hidden="true" />
                {t('refresh')}
              </Link>
            ) : null}
            <Link
              href={`/invoices/${data.invoiceId}`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t('viewInvoice')}
            </Link>
            <Link href="/invoices" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              {t('viewInvoices')}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
