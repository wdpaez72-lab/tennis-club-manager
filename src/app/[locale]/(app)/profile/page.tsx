import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ChevronRight, IdCard, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateOnly, getInitials } from '@/lib/format';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getMemberScope, toMemberView } from '@/modules/members/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Portal');
  return { title: t('metaTitle') };
}

export default async function ProfilePage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const [t, membersT] = await Promise.all([getTranslations('Portal'), getTranslations('Members')]);
  const scope = await getMemberScope(ctx);
  const self = scope.self ? toMemberView(ctx, scope.self) : null;
  const juniors = scope.juniors.map(({ member, relationship }) => ({
    view: toMemberView(ctx, member),
    relationship,
  }));
  const hasAnything = self !== null || juniors.length > 0;

  const categoryLabel = (category: 'adult' | 'junior') =>
    category === 'adult' ? membersT('categoryAdult') : membersT('categoryJunior');
  const statusLabel = (status: 'active' | 'inactive') =>
    status === 'active' ? membersT('statusActive') : membersT('statusInactive');

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      {!hasAnything ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
              <IdCard className="size-6" aria-hidden="true" />
            </span>
            <p className="text-base font-semibold">{t('noProfileTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('noProfileDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {self ? (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <IdCard className="size-4" aria-hidden="true" />
                  </span>
                  {t('myProfileTitle')}
                </CardTitle>
                <CardDescription>{t('myProfileDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex items-center gap-4">
                  <span
                    className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary text-base font-semibold text-primary-foreground"
                    aria-hidden="true"
                  >
                    {getInitials(self.fullName)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold">{self.fullName}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge variant={self.category === 'junior' ? 'accent' : 'secondary'}>
                        {categoryLabel(self.category)} · {self.age}
                      </Badge>
                      <Badge variant={self.status === 'active' ? 'success' : 'outline'}>
                        {statusLabel(self.status)}
                      </Badge>
                    </div>
                  </div>
                </div>
                <dl className="space-y-3">
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('birthDateLabel')}</dt>
                    <dd className="text-sm font-medium">
                      {formatDateOnly(self.birthDate, ctx.settings.locale)}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('emailLabel')}</dt>
                    <dd className="text-sm font-medium break-all">{self.email ?? '—'}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('phoneLabel')}</dt>
                    <dd className="text-sm font-medium">{self.phone ?? '—'}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-3">
                  <Link href={`/members/${self.id}`} className={buttonVariants({ size: 'sm' })}>
                    {t('viewMyProfile')}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Link>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t('contactClub')}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Users className="size-4" aria-hidden="true" />
                </span>
                {t('familyTitle')}
              </CardTitle>
              <CardDescription>{t('familyDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              {juniors.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted-foreground">{t('noFamily')}</p>
              ) : (
                <ul className="space-y-3">
                  {juniors.map(({ view, relationship }) => (
                    <li key={view.id}>
                      <Link
                        href={`/members/${view.id}`}
                        className="group flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-3.5 transition-colors hover:border-primary/30 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                      >
                        <span
                          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-primary"
                          aria-hidden="true"
                        >
                          {getInitials(view.fullName)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{view.fullName}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {t('guardianRelationship', { relationship })}
                          </span>
                          <span className="mt-1.5 flex flex-wrap gap-1.5">
                            <Badge variant={view.category === 'junior' ? 'accent' : 'secondary'}>
                              {categoryLabel(view.category)} · {view.age}
                            </Badge>
                            <Badge variant={view.status === 'active' ? 'success' : 'outline'}>
                              {statusLabel(view.status)}
                            </Badge>
                          </span>
                        </span>
                        <ChevronRight
                          className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
