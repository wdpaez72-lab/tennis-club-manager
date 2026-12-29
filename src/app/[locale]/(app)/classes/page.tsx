import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CalendarDays, MapPin, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import {
  getMemberProgramParticipation,
  listWaitlistOffersForScope,
} from '@/modules/scheduling/enrollments';
import { listCatalogPrograms } from '@/modules/scheduling/programs';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { WaitlistOfferBanner } from '@/components/scheduling/waitlist-offer-banner';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Classes');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

const CATALOG_KINDS = ['group_class', 'clinic', 'camp', 'event'] as const;

export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; kind?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('classes:view')) return <ForbiddenCard />;

  const [t, ts, td] = await Promise.all([
    getTranslations('Classes'),
    getTranslations('Scheduling'),
    getTranslations('Classes.detail'),
  ]);
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const kindParam = first(sp.kind);
  const kind = (CATALOG_KINDS as readonly string[]).includes(kindParam)
    ? (kindParam as (typeof CATALOG_KINDS)[number])
    : undefined;

  const programs = await listCatalogPrograms(ctx, { q: q || undefined, kind });
  const [participation, offers] = await Promise.all([
    getMemberProgramParticipation(
      ctx,
      programs.map((p) => p.id),
    ),
    listWaitlistOffersForScope(ctx),
  ]);
  const activeProgramIds = new Set(
    participation.enrollments.filter((e) => e.status === 'active').map((e) => e.programId),
  );
  const waitlistedProgramIds = new Set(
    participation.waitlist
      .filter((e) => e.status === 'waiting' || e.status === 'offered')
      .map((e) => e.programId),
  );
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const money = (cents: number) => formatMoney(cents, { locale, currency: rawCurrency || 'COP' });

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <WaitlistOfferBanner
        offers={offers.map((offer) => ({
          entryId: offer.entryId,
          programId: offer.programId,
          programName: offer.programName,
          memberName: offer.memberName,
          expiresAtIso: offer.expiresAt.toISOString(),
          expiresLabel: formatDateTimeInTimeZone(offer.expiresAt, timezone, locale),
        }))}
      />

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="classes-q">{t('searchPlaceholder')}</Label>
              <Input
                id="classes-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="classes-kind">{t('kindFilter')}</Label>
              <Select id="classes-kind" name="kind" defaultValue={kind ?? ''}>
                <option value="">{t('allKinds')}</option>
                {CATALOG_KINDS.map((value) => (
                  <option key={value} value={value}>
                    {ts(`programKind.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {q || kind ? (
                <Link href="/classes" className={buttonVariants({ variant: 'ghost' })}>
                  {t('clearFilters')}
                </Link>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      {programs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="text-base font-semibold">{t('emptyTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('emptyDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {programs.map((program) => {
            const enrolled = activeProgramIds.has(program.id);
            const waitlisted = waitlistedProgramIds.has(program.id);
            return (
              <li key={program.id} className="min-w-0">
                <Card className="flex h-full min-w-0 flex-col">
                  <CardContent className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <p className="text-base font-semibold break-words">{program.name}</p>
                        <Badge variant="secondary">{ts(`programKind.${program.kind}`)}</Badge>
                      </div>
                      <p className="shrink-0 text-base font-semibold tabular-nums">
                        {program.priceCents > 0 ? money(program.priceCents) : td('emptyPrice')}
                      </p>
                    </div>
                    {program.description ? (
                      <p className="line-clamp-3 text-sm leading-relaxed break-words text-muted-foreground">
                        {program.description}
                      </p>
                    ) : null}
                    <div className="space-y-1.5 text-xs text-muted-foreground">
                      {program.startTime && program.endTime ? (
                        <p className="flex items-center gap-1.5">
                          <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
                          {program.kind === 'group_class'
                            ? `${ts(`weekdays.${program.recurrenceWeekday ?? 0}`)} · ${program.startTime}–${program.endTime}`
                            : `${program.startTime}–${program.endTime}`}
                        </p>
                      ) : null}
                      {program.facilityName ? (
                        <p className="flex items-center gap-1.5">
                          <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                          {program.facilityName}
                        </p>
                      ) : null}
                      <p className="flex items-center gap-1.5">
                        <Users className="size-3.5 shrink-0" aria-hidden="true" />
                        {program.isFull
                          ? t('full')
                          : program.spotsLeft !== null
                            ? t('spotsLeft', { count: program.spotsLeft })
                            : String(program.enrolledCount)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {enrolled ? <Badge variant="success">{t('enrolled')}</Badge> : null}
                      {waitlisted ? <Badge variant="accent">{t('waitlisted')}</Badge> : null}
                      {program.isFull ? <Badge variant="outline">{t('full')}</Badge> : null}
                    </div>
                    <div className="mt-auto pt-2">
                      <Link
                        href={`/classes/${program.id}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        {t('viewDetail')}
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
