import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, CalendarDays, Clock, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateTimeInTimeZone, formatTimeInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getCatalogProgramDetail } from '@/modules/scheduling/calendar';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import {
  CancelEnrollmentPanel,
  ClassEnrollForm,
  JoinWaitlistForm,
  LeaveWaitlistButton,
} from '@/components/scheduling/scheduling-forms';
import { WaitlistOfferBanner } from '@/components/scheduling/waitlist-offer-banner';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Classes.detail');
  return { title: t('metaTitle') };
}

export default async function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('classes:view')) return <ForbiddenCard />;
  const [t, tc, ts, tw, tcal, { id }] = await Promise.all([
    getTranslations('Classes'),
    getTranslations('Classes.detail'),
    getTranslations('Scheduling'),
    getTranslations('Waitlist'),
    getTranslations('CalendarPage'),
    params,
  ]);

  let detail;
  try {
    detail = await getCatalogProgramDetail(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={tc('metaTitle')}
          description={t('emptyDescription')}
          backHref="/classes"
          backLabel={tc('backToClasses')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { program, sessions, enrollments, waitlist, offers, members } = detail;
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const money = (cents: number) => formatMoney(cents, { locale, currency: rawCurrency || 'COP' });
  const date = (value: string) => formatDateOnly(value, locale);
  const memberName = new Map(members.map((m) => [m.id, m.fullName]));
  const activeEnrollments = enrollments.filter((entry) => entry.status === 'active');
  const memberOptions = members.map((m) => ({ id: m.id, label: m.fullName }));
  const canEnroll =
    ctx.permissions.includes('enrollments:self') || ctx.permissions.includes('enrollments:manage');
  const canJoinWaitlist =
    ctx.permissions.includes('waitlist:join') || ctx.permissions.includes('enrollments:manage');

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href="/classes"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {tc('backToClasses')}
        </Link>
        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
              {program.name}
            </h1>
            <Badge variant="secondary">{ts(`programKind.${program.kind}`)}</Badge>
            {program.isFull ? <Badge variant="outline">{t('full')}</Badge> : null}
          </div>
          {program.description ? (
            <p className="max-w-2xl text-sm leading-relaxed break-words text-muted-foreground sm:text-base">
              {program.description}
            </p>
          ) : null}
        </header>
      </div>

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <CalendarDays className="size-4" aria-hidden="true" />
                </span>
                {tc('sessionsTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tc('noSessions')}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {sessions.map((session) => (
                    <li
                      key={session.id}
                      className="flex min-w-0 flex-col gap-1 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium">
                          {date(getDateKeyInTimeZone(session.startsAt, timezone))}
                        </p>
                        <Badge variant={session.status === 'scheduled' ? 'success' : 'outline'}>
                          {ts(`sessionStatus.${session.status}`)}
                        </Badge>
                      </div>
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                        {formatTimeInTimeZone(session.startsAt, timezone, locale)} –{' '}
                        {formatTimeInTimeZone(session.endsAt, timezone, locale)}
                        {session.facilityName ? ` · ${session.facilityName}` : ''}
                        {session.coachName ? ` · ${session.coachName}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Users className="size-4" aria-hidden="true" />
                </span>
                {tc('enrollTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{tc('priceLabel')}</dt>
                  <dd className="font-medium tabular-nums">
                    {program.priceCents > 0 ? money(program.priceCents) : tc('emptyPrice')}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{tc('capacityLabel')}</dt>
                  <dd className="font-medium">
                    {program.capacity !== null
                      ? tc('enrolledValue', {
                          count: detail.enrolledCount,
                          capacity: program.capacity,
                        })
                      : String(detail.enrolledCount)}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{tc('coachLabel')}</dt>
                  <dd className="font-medium break-words">{program.coachName ?? ts('noCoach')}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{tc('facilityLabel')}</dt>
                  <dd className="font-medium break-words">
                    {program.facilityName ?? ts('noFacility')}
                  </dd>
                </div>
              </dl>

              {activeEnrollments.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-sm font-medium">{tc('alreadyEnrolled')}</p>
                  <ul className="space-y-2">
                    {activeEnrollments.map((entry) => (
                      <li
                        key={entry.id}
                        className="min-w-0 space-y-2 rounded-lg border border-border p-3"
                      >
                        <p className="text-sm font-medium">
                          {memberName.get(entry.memberId) ?? entry.memberId}
                        </p>
                        <CancelEnrollmentPanel
                          enrollmentId={entry.id}
                          programId={program.id}
                          labels={{
                            cancel: tc('cancelEnrollment'),
                            cancelling: tc('cancellingEnrollment'),
                            reason: tc('cancelReason'),
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {waitlist.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-sm font-medium">{tc('waitlistPositions')}</p>
                  <ul className="space-y-2">
                    {waitlist.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm break-words">
                            {tc('waitlistPosition', {
                              member: memberName.get(entry.memberId) ?? entry.memberId,
                              position: entry.position,
                            })}
                          </p>
                          <Badge variant={entry.status === 'offered' ? 'accent' : 'secondary'}>
                            {ts(`waitlistStatus.${entry.status}`)}
                          </Badge>
                        </div>
                        <LeaveWaitlistButton
                          entryId={entry.id}
                          programId={program.id}
                          label={tw('decline')}
                          pendingLabel={tw('declining')}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {!canEnroll ? (
                <p className="text-sm text-muted-foreground">{tc('noPermission')}</p>
              ) : program.isFull ? (
                <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {tc('fullNotice')}
                  </p>
                  {program.waitlistEnabled && canJoinWaitlist ? (
                    <JoinWaitlistForm programId={program.id} members={memberOptions} />
                  ) : (
                    <p className="text-xs text-muted-foreground">{ts('full')}</p>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border p-4">
                  <ClassEnrollForm programId={program.id} members={memberOptions} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{tc('scheduleLabel')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {program.kind === 'group_class' && program.startTime && program.endTime
                  ? `${ts(`weekdays.${program.recurrenceWeekday ?? 0}`)} · ${program.startTime}–${program.endTime}`
                  : program.startTime && program.endTime
                    ? `${program.startTime}–${program.endTime}`
                    : tc('noSessions')}
              </p>
              <p className="text-muted-foreground">
                {date(program.startDate)}
                {program.endDate ? ` – ${date(program.endDate)}` : ''}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href="/calendar"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {tcal('titleOwn')}
                </Link>
                <Link href="/classes" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                  {tc('backToClasses')}
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
