import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Pencil, Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listPlans } from '@/modules/memberships/plans';
import { setPlanActiveAction } from '@/modules/memberships/actions';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Plans');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    status?: string | string[];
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
  if (!ctx.permissions.includes('plans:view') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }

  const [t, tb] = await Promise.all([getTranslations('Plans'), getTranslations('Billing')]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const statusParam = first(sp.status);
  const status = ['active', 'archived', 'all'].includes(statusParam) ? statusParam : 'all';
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const result = await listPlans(
    ctx,
    { q: q || undefined, status: status as 'active' | 'archived' | 'all' },
    { page, pageSize: 20 },
  );
  const canManage = ctx.permissions.includes('plans:manage');
  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status !== 'all') params.set('status', status);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/plans?${query}` : '/plans';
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
          <Link href="/plans/new" className={buttonVariants({ className: 'w-fit shrink-0' })}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newPlan')}
          </Link>
        ) : null}
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="plans-q">{tb('searchLabel')}</Label>
              <Input
                id="plans-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="plans-status">{t('statusLabel')}</Label>
              <Select id="plans-status" name="status" defaultValue={status}>
                <option value="all">{t('allStatuses')}</option>
                <option value="active">{t('activeFilter')}</option>
                <option value="archived">{t('archivedFilter')}</option>
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={tb('filterSubmit')}>{tb('filterSubmit')}</SubmitButton>
              {q || status !== 'all' ? (
                <Link href="/plans" className={buttonVariants({ variant: 'ghost' })}>
                  {tb('clearFilters')}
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
          <p className="text-sm text-muted-foreground">
            {tb('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((plan) => (
              <li key={plan.id}>
                <Card className="min-w-0">
                  <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1.5">
                        <p className="text-base font-semibold break-words">{plan.name}</p>
                        {plan.description ? (
                          <p className="text-sm leading-relaxed break-words text-muted-foreground">
                            {plan.description}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Badge variant={plan.active ? 'success' : 'outline'}>
                            {plan.active ? t('statusActive') : t('statusArchived')}
                          </Badge>
                          <Badge variant="secondary">
                            {tb(`billingPeriod.${plan.billingPeriod}`)}
                          </Badge>
                        </div>
                      </div>
                      <div className="shrink-0 sm:text-right">
                        <p className="text-lg font-semibold tabular-nums">
                          {money(plan.priceCents)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {plan.billingPeriod === 'annual'
                            ? tb('perPeriodAnnual')
                            : tb('perPeriodMonthly')}
                        </p>
                      </div>
                    </div>
                    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                      <div className="min-w-0 rounded-lg bg-muted/30 p-2.5">
                        <dt className="text-xs text-muted-foreground">{t('columns.joiningFee')}</dt>
                        <dd className="font-medium tabular-nums">{money(plan.joiningFeeCents)}</dd>
                      </div>
                      <div className="min-w-0 rounded-lg bg-muted/30 p-2.5">
                        <dt className="text-xs text-muted-foreground">{t('columns.grace')}</dt>
                        <dd className="font-medium">
                          {plan.gracePeriodDays === null
                            ? t('graceClubDefault', { days: ctx.settings.gracePeriodDays })
                            : t('graceDaysValue', { days: plan.gracePeriodDays })}
                        </dd>
                      </div>
                      <div className="min-w-0 rounded-lg bg-muted/30 p-2.5">
                        <dt className="text-xs text-muted-foreground">{t('columns.period')}</dt>
                        <dd className="font-medium">{tb(`billingPeriod.${plan.billingPeriod}`)}</dd>
                      </div>
                    </dl>
                    {canManage ? (
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/plans/${plan.id}`}
                          className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                          {t('editAction')}
                        </Link>
                        <form action={setPlanActiveAction}>
                          <input type="hidden" name="planId" value={plan.id} />
                          <input
                            type="hidden"
                            name="active"
                            value={plan.active ? 'false' : 'true'}
                          />
                          <SubmitButton
                            variant={plan.active ? 'ghost' : 'default'}
                            size="sm"
                            pendingChildren={plan.active ? t('archiving') : t('reactivating')}
                          >
                            {plan.active ? t('archive') : t('reactivate')}
                          </SubmitButton>
                        </form>
                      </div>
                    ) : null}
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
                  {tb('previousPage')}
                </Link>
              ) : (
                <span />
              )}
              <span className="text-sm text-muted-foreground">
                {tb('pageInfo', { page: result.page, pages: totalPages })}
              </span>
              {page < totalPages ? (
                <Link
                  href={pageHref(page + 1)}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {tb('nextPage')}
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
