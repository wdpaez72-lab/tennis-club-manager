import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ChevronLeft, ChevronRight, Plus, Search, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getInitials } from '@/lib/format';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { hasClubWideMemberScope, listMembers, type MembersPage } from '@/modules/members/service';
import {
  MEMBER_CATEGORIES,
  MEMBER_STATUSES,
  type MemberCategory,
  type MemberStatus,
} from '@/modules/members/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Members');
  return { title: t('metaTitle') };
}

interface MembersSearchParams {
  q?: string | string[];
  status?: string | string[];
  category?: string | string[];
  page?: string | string[];
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function membersHref(params: {
  q?: string;
  status?: string;
  category?: string;
  page?: number;
}): string {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.category) search.set('category', params.category);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  const query = search.toString();
  return query ? `/members?${query}` : '/members';
}

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<MembersSearchParams>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const sp = await searchParams;
  const q = first(sp.q).trim().slice(0, 120);
  const rawStatus = first(sp.status);
  const status: MemberStatus | undefined = (MEMBER_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as MemberStatus)
    : undefined;
  const rawCategory = first(sp.category);
  const category: MemberCategory | undefined = (MEMBER_CATEGORIES as readonly string[]).includes(
    rawCategory,
  )
    ? (rawCategory as MemberCategory)
    : undefined;
  const parsedPage = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  let result: MembersPage;
  try {
    result = await listMembers(
      ctx,
      { q: q || undefined, status, category },
      { page, pageSize: 20 },
    );
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const t = await getTranslations('Members');
  const clubWide = hasClubWideMemberScope(ctx);
  const canCreate = clubWide && ctx.permissions.includes('members:manage');
  const filtersActive = Boolean(q || status || category);
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));

  const categoryLabel = (value: MemberCategory) =>
    value === 'adult' ? t('categoryAdult') : t('categoryJunior');
  const statusLabel = (value: MemberStatus) =>
    value === 'active' ? t('statusActive') : t('statusInactive');

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {clubWide ? t('subtitle') : t('subtitleOwnScope')}
          </p>
        </div>
        {canCreate ? (
          <Link href="/members/new" className={buttonVariants({ className: 'sm:shrink-0' })}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newMember')}
          </Link>
        ) : null}
      </header>

      <Card className="gap-0 py-0">
        <CardContent className="p-4 sm:p-5">
          <form
            method="get"
            action="/members"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12"
          >
            <div className="space-y-2 sm:col-span-2 lg:col-span-5">
              <Label htmlFor="members-q">{t('searchLabel')}</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="members-q"
                  name="q"
                  type="search"
                  defaultValue={q}
                  placeholder={t('searchPlaceholder')}
                  maxLength={120}
                  className="pl-9"
                />
              </div>
            </div>
            <div className="space-y-2 lg:col-span-3">
              <Label htmlFor="members-status">{t('statusFilterLabel')}</Label>
              <Select id="members-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                <option value="active">{t('statusActive')}</option>
                <option value="inactive">{t('statusInactive')}</option>
              </Select>
            </div>
            <div className="space-y-2 lg:col-span-2">
              <Label htmlFor="members-category">{t('categoryFilterLabel')}</Label>
              <Select id="members-category" name="category" defaultValue={category ?? ''}>
                <option value="">{t('allCategories')}</option>
                <option value="adult">{t('categoryAdult')}</option>
                <option value="junior">{t('categoryJunior')}</option>
              </Select>
            </div>
            <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row sm:items-end lg:col-span-2 lg:flex-col">
              <button type="submit" className={buttonVariants({ className: 'w-full' })}>
                <Search className="size-4" aria-hidden="true" />
                {t('filterSubmit')}
              </button>
              {filtersActive ? (
                <Link
                  href="/members"
                  className={buttonVariants({
                    variant: 'ghost',
                    className: 'w-full',
                  })}
                >
                  {t('clearFilters')}
                </Link>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t('resultsCount', { total: result.total })}
        </p>
        {totalPages > 1 ? (
          <p className="text-xs text-muted-foreground">
            {t('pageInfo', { page: result.page, pages: totalPages })}
          </p>
        ) : null}
      </div>

      {result.items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
              <Users className="size-6" aria-hidden="true" />
            </span>
            {!clubWide && result.total === 0 ? (
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                {t('emptyOwnScope')}
              </p>
            ) : (
              <>
                <p className="text-base font-semibold">{t('emptyTitle')}</p>
                <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                  {t('emptyDescription')}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3">
          {result.items.map((member) => {
            const contact = [member.documentNumber, member.email ?? member.phone]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={member.id} className="min-w-0">
                <Link
                  href={`/members/${member.id}`}
                  className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-xs transition-colors hover:border-primary/30 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none sm:gap-4"
                >
                  <span
                    className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-primary"
                    aria-hidden="true"
                  >
                    {getInitials(member.fullName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{member.fullName}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {contact || t('noContact')}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge variant={member.category === 'junior' ? 'accent' : 'secondary'}>
                        {categoryLabel(member.category)} · {t('ageValue', { age: member.age })}
                      </Badge>
                      <Badge variant={member.status === 'active' ? 'success' : 'outline'}>
                        {statusLabel(member.status)}
                      </Badge>
                      {member.hasAccount ? (
                        <Badge variant="outline">{t('accountActive')}</Badge>
                      ) : null}
                      {member.category === 'junior' && member.guardianCount > 0 ? (
                        <Badge variant="outline">
                          {t('guardianCount', { count: member.guardianCount })}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <ChevronRight
                    className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav
          aria-label={t('pageInfo', { page: result.page, pages: totalPages })}
          className="flex items-center justify-between gap-3"
        >
          {result.page > 1 ? (
            <Link
              href={membersHref({ q, status, category, page: result.page - 1 })}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
              {t('previousPage')}
            </Link>
          ) : (
            <span />
          )}
          {result.page < totalPages ? (
            <Link
              href={membersHref({ q, status, category, page: result.page + 1 })}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {t('nextPage')}
              <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
