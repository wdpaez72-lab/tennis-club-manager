import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listPrograms } from '@/modules/scheduling/programs';
import { setProgramActiveAction } from '@/modules/scheduling/actions';
import { PROGRAM_KINDS } from '@/modules/scheduling/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Programs');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    kind?: string | string[];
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
  if (!ctx.permissions.includes('classes:view')) return <ForbiddenCard />;
  const clubWide = hasClubWideMemberScope(ctx);

  const [t, ts, tb, tn] = await Promise.all([
    getTranslations('Programs'),
    getTranslations('Scheduling'),
    getTranslations('Billing'),
    getTranslations('Nav'),
  ]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const kindParam = first(sp.kind);
  const kind = (PROGRAM_KINDS as readonly string[]).includes(kindParam) ? kindParam : undefined;
  const statusParam = first(sp.status);
  const status = ['active', 'archived', 'all'].includes(statusParam) ? statusParam : 'all';
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  let result;
  try {
    result = await listPrograms(
      ctx,
      { q: q || undefined, kind, status: status as 'active' | 'archived' | 'all' },
      { page, pageSize: 20 },
    );
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const canManage = clubWide && ctx.permissions.includes('classes:manage');
  const canViewFacilities = clubWide && ctx.permissions.includes('bookings:view');
  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (kind) params.set('kind', kind);
    if (status !== 'all') params.set('status', status);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/programs?${query}` : '/programs';
  };

  const scheduleLabel = (program: (typeof result.items)[number]) => {
    if (!program.startTime || !program.endTime) return t('scheduleNone');
    if (program.kind === 'group_class') {
      const weekday = program.recurrenceWeekday ?? 0;
      return t('scheduleWeekly', {
        weekday: ts(`weekdaysShort.${weekday}`),
        start: program.startTime,
        end: program.endTime,
      });
    }
    return t('scheduleDaily', { start: program.startTime, end: program.endTime });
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
        <div className="flex flex-wrap gap-2">
          {canViewFacilities ? (
            <Link href="/facilities" className={buttonVariants({ variant: 'outline' })}>
              {tn('facilities')}
            </Link>
          ) : null}
          {canManage ? (
            <Link href="/programs/new" className={buttonVariants()}>
              <Plus className="size-4" aria-hidden="true" />
              {t('newProgram')}
            </Link>
          ) : null}
        </div>
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_minmax(0,10rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="programs-q">{t('searchLabel')}</Label>
              <Input
                id="programs-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="programs-kind">{t('kindFilter')}</Label>
              <Select id="programs-kind" name="kind" defaultValue={kind ?? ''}>
                <option value="">{t('allKinds')}</option>
                {PROGRAM_KINDS.map((value) => (
                  <option key={value} value={value}>
                    {ts(`programKind.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="programs-status">{t('statusLabel')}</Label>
              <Select id="programs-status" name="status" defaultValue={status}>
                <option value="all">{t('allStatuses')}</option>
                <option value="active">{t('activeFilter')}</option>
                <option value="archived">{t('archivedFilter')}</option>
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {q || kind || status !== 'all' ? (
                <Link href="/programs" className={buttonVariants({ variant: 'ghost' })}>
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
          <p className="text-sm text-muted-foreground">
            {tb('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((program) => (
              <li key={program.id}>
                <Card className="min-w-0">
                  <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1.5">
                        <p className="text-base font-semibold break-words">{program.name}</p>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={program.active ? 'success' : 'outline'}>
                            {program.active ? t('statusActive') : t('statusArchived')}
                          </Badge>
                          <Badge variant="secondary">{ts(`programKind.${program.kind}`)}</Badge>
                          <Badge variant="outline">{scheduleLabel(program)}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {program.facilityName ?? ts('noFacility')}
                          {program.coachName ? ` · ${program.coachName}` : ''}
                          {program.capacity !== null
                            ? ` · ${ts('capacityValue', { count: program.capacity })}`
                            : ''}
                        </p>
                      </div>
                      <div className="shrink-0 sm:text-right">
                        <p className="text-base font-semibold tabular-nums">
                          {program.priceCents > 0 ? money(program.priceCents) : t('priceFree')}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {ts(`cadence.${program.billingCadence}`)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/programs/${program.id}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        {t('viewDetail')}
                      </Link>
                      {canManage ? (
                        <>
                          <Link
                            href={`/programs/${program.id}/edit`}
                            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                          >
                            {t('editAction')}
                          </Link>
                          <form action={setProgramActiveAction}>
                            <input type="hidden" name="programId" value={program.id} />
                            <input
                              type="hidden"
                              name="active"
                              value={program.active ? 'false' : 'true'}
                            />
                            <SubmitButton
                              variant="ghost"
                              size="sm"
                              pendingChildren={program.active ? t('archiving') : t('reactivating')}
                            >
                              {program.active ? t('archive') : t('reactivate')}
                            </SubmitButton>
                          </form>
                        </>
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
