import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Paperclip, Pencil, Plus, ReceiptText } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listExpenses } from '@/modules/expenses/service';
import { EXPENSE_CATEGORIES, EXPENSE_PAYMENT_METHODS } from '@/modules/expenses/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { DeleteExpenseButton } from '@/components/expenses/expense-actions';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Expenses');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string | string[];
    to?: string | string[];
    category?: string | string[];
    paymentMethod?: string | string[];
    q?: string | string[];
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
  if (!hasClubWideMemberScope(ctx) || !ctx.permissions.includes('expenses:view')) {
    return <ForbiddenCard />;
  }

  const [t, tb] = await Promise.all([getTranslations('Expenses'), getTranslations('Billing')]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const from = first(sp.from).trim();
  const to = first(sp.to).trim();
  const categoryParam = first(sp.category);
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(categoryParam)
    ? (categoryParam as (typeof EXPENSE_CATEGORIES)[number])
    : undefined;
  const methodParam = first(sp.paymentMethod);
  const paymentMethod = (EXPENSE_PAYMENT_METHODS as readonly string[]).includes(methodParam)
    ? (methodParam as (typeof EXPENSE_PAYMENT_METHODS)[number])
    : undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const result = await listExpenses(
    ctx,
    {
      from: from || undefined,
      to: to || undefined,
      category,
      paymentMethod,
      q: q || undefined,
    },
    { page, pageSize: 20 },
  );
  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const canManage = ctx.permissions.includes('expenses:manage');
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const hasFilters = Boolean(q || from || to || category || paymentMethod);

  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (category) params.set('category', category);
    if (paymentMethod) params.set('paymentMethod', paymentMethod);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/expenses?${query}` : '/expenses';
  };

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t('subtitle')}
          </p>
        </div>
        {canManage ? (
          <Link href="/expenses/new" className={buttonVariants({ className: 'w-fit shrink-0' })}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newExpense')}
          </Link>
        ) : null}
      </header>

      {!canManage ? (
        <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed text-muted-foreground">
          {t('readOnlyNotice')}
        </div>
      ) : null}

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_minmax(0,10rem)_minmax(0,9rem)_minmax(0,9rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expenses-q">{t('filters.search')}</Label>
              <Input
                id="expenses-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('filters.searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expenses-category">{t('filters.category')}</Label>
              <Select id="expenses-category" name="category" defaultValue={category ?? ''}>
                <option value="">{t('filters.allCategories')}</option>
                {EXPENSE_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {t(`categories.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expenses-method">{t('filters.method')}</Label>
              <Select id="expenses-method" name="paymentMethod" defaultValue={paymentMethod ?? ''}>
                <option value="">{t('filters.allMethods')}</option>
                {EXPENSE_PAYMENT_METHODS.map((value) => (
                  <option key={value} value={value}>
                    {t(`methods.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expenses-from">{t('filters.from')}</Label>
              <Input id="expenses-from" name="from" type="date" defaultValue={from} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expenses-to">{t('filters.to')}</Label>
              <Input id="expenses-to" name="to" type="date" defaultValue={to} />
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filters.submit')}>
                {t('filters.submit')}
              </SubmitButton>
              {hasFilters ? (
                <Link href="/expenses" className={buttonVariants({ variant: 'ghost' })}>
                  {t('filters.clear')}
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
              {t('emptyDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((expense) => (
              <li key={expense.id}>
                <Card className="min-w-0">
                  <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold break-words">{expense.vendor}</span>
                          <Badge variant="secondary">{t(`categories.${expense.category}`)}</Badge>
                        </div>
                        <p className="text-sm break-words text-muted-foreground">
                          {expense.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateOnly(expense.expenseDate, locale)} ·{' '}
                          {t(`methods.${expense.paymentMethod}`)}
                          {expense.reference ? ` · ${expense.reference}` : ''}
                        </p>
                        {expense.notes ? (
                          <p className="text-xs break-words text-muted-foreground">
                            {expense.notes}
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0 sm:text-right">
                        <p className="text-base font-semibold tabular-nums">
                          {money(expense.amountCents)}
                        </p>
                        {expense.createdByName ? (
                          <p className="text-xs text-muted-foreground">{expense.createdByName}</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {expense.attachmentId ? (
                        <a
                          href={`/api/documents/expenses/${expense.id}/receipt`}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        >
                          <Paperclip className="size-4" aria-hidden="true" />
                          {t('viewReceipt')}
                        </a>
                      ) : null}
                      {canManage ? (
                        <>
                          <Link
                            href={`/expenses/${expense.id}`}
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                            {t('editAction')}
                          </Link>
                          <DeleteExpenseButton expenseId={expense.id} />
                        </>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
          {totalPages > 1 ? (
            <nav className="flex items-center justify-between gap-2" aria-label={tb('pageInfo')}>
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
