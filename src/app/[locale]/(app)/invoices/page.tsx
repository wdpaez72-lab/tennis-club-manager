import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listInvoices } from '@/modules/finance/invoices';
import { INVOICE_STATUSES } from '@/modules/finance/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { InvoiceStatusBadge } from '@/components/billing/status-badges';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Invoices');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    q?: string | string[];
    memberId?: string | string[];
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

  const [t, tb] = await Promise.all([getTranslations('Invoices'), getTranslations('Billing')]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const statusParam = first(sp.status);
  const status = (INVOICE_STATUSES as readonly string[]).includes(statusParam)
    ? (statusParam as (typeof INVOICE_STATUSES)[number])
    : undefined;
  const memberId = first(sp.memberId).trim() || undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const clubWide = hasClubWideMemberScope(ctx);

  const result = await listInvoices(
    ctx,
    { q: q || undefined, status, memberId },
    { page, pageSize: 20 },
  );
  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canCreate = clubWide && ctx.permissions.includes('invoices:manage');

  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status) params.set('status', status);
    if (memberId) params.set('memberId', memberId);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/invoices?${query}` : '/invoices';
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
        {canCreate ? (
          <Link href="/invoices/new" className={buttonVariants({ className: 'w-fit shrink-0' })}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newInvoice')}
          </Link>
        ) : null}
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]"
          >
            {memberId ? <input type="hidden" name="memberId" value={memberId} /> : null}
            <div className="min-w-0 space-y-2">
              <Label htmlFor="invoices-q">{t('searchLabel')}</Label>
              <Input
                id="invoices-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="invoices-status">{t('statusLabel')}</Label>
              <Select id="invoices-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('statusLabel')}</option>
                {INVOICE_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {tb(`invoiceStatus.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {q || status || memberId ? (
                <Link href="/invoices" className={buttonVariants({ variant: 'ghost' })}>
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
            {result.items.map((invoice) => (
              <li key={invoice.id}>
                <Link
                  href={`/invoices/${invoice.id}`}
                  aria-label={t('viewAria', { number: invoice.number })}
                  className="block min-w-0 rounded-xl border border-border bg-card transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                >
                  <div className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{invoice.number}</span>
                        <InvoiceStatusBadge status={invoice.status} />
                      </div>
                      <p className="text-sm break-words text-muted-foreground">
                        {invoice.memberName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t('columns.issueDate')}: {date(invoice.issueDate)} · {t('columns.dueDate')}
                        : {date(invoice.dueDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 sm:flex-col sm:items-end sm:gap-0.5 sm:text-right">
                      <span className="text-base font-semibold tabular-nums">
                        {money(invoice.totalCents)}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {invoice.status === 'paid' || invoice.status === 'void'
                          ? t('paidInFull')
                          : t('balanceOwed', { amount: money(invoice.balanceCents) })}
                      </span>
                    </div>
                  </div>
                </Link>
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
