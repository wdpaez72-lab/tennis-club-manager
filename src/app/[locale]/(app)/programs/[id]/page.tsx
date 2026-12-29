import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, CalendarDays, ClipboardCheck, Clock, Pencil, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatDateTimeInTimeZone, formatTimeInTimeZone, getDateKeyInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope, listMembers } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getProgramDetail } from '@/modules/scheduling/programs';
import { listWaitlistOffersForScope } from '@/modules/scheduling/enrollments';
import { markAttendanceAction, setProgramActiveAction } from '@/modules/scheduling/actions';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import {
  CancelEnrollmentPanel,
  LeaveWaitlistButton,
  ProgramEnrollForm,
} from '@/components/scheduling/scheduling-forms';
import { WaitlistOfferBanner } from '@/components/scheduling/waitlist-offer-banner';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('ProgramDetail');
  return { title: t('metaTitle') };
}

export default async function ProgramDetailPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('classes:view')) return <ForbiddenCard />;
  const [t, ts, tg, { id }] = await Promise.all([
    getTranslations('ProgramDetail'),
    getTranslations('Scheduling'),
    getTranslations('Programs'),
    params,
  ]);

  let detail;
  try {
    detail = await getProgramDetail(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('metaTitle')}
          description={tg('emptyDescription')}
          backHref="/programs"
          backLabel={t('backToPrograms')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { program, sessions, activeEnrollments, waitlist } = detail;
  const clubWide = hasClubWideMemberScope(ctx);
  const canManageProgram = clubWide && ctx.permissions.includes('classes:manage');
  const canEnroll = clubWide && ctx.permissions.includes('enrollments:manage');
  const canOverride = clubWide && ctx.permissions.includes('bookings:override');
  const canManageAttendance = clubWide && ctx.permissions.includes('classes:manage');
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const money = (cents: number) => formatMoney(cents, { locale, currency: rawCurrency || 'COP' });
  const date = (value: string) => formatDateOnly(value, locale);
  const dateTime = (value: Date) => formatDateTimeInTimeZone(value, timezone, locale);

  const memberOptions = canEnroll
    ? (await listMembers(ctx, { status: 'active' }, { pageSize: 100 })).items.map((member) => ({
        id: member.id,
        label: member.documentNumber
          ? `${member.fullName} · ${member.documentNumber}`
          : member.fullName,
      }))
    : [];
  const offers = clubWide ? [] : await listWaitlistOffersForScope(ctx);

  const horizonDays = program.bookingHorizonDays ?? ctx.settings.bookingHorizonDays;
  const cancellationHours = program.cancellationWindowHours ?? ctx.settings.cancellationWindowHours;
  const offerHours = program.waitlistOfferExpiryHours ?? ctx.settings.waitlistOfferExpiryHours;

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <div className="space-y-4">
        <Link
          href="/programs"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToPrograms')}
        </Link>
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
              {program.name}
            </h1>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant={program.active ? 'success' : 'outline'}>
                {program.active ? tg('statusActive') : tg('statusArchived')}
              </Badge>
              <Badge variant="secondary">{ts(`programKind.${program.kind}`)}</Badge>
              <Badge variant="accent">{ts(`cadence.${program.billingCadence}`)}</Badge>
            </div>
            {program.description ? (
              <p className="max-w-2xl text-sm leading-relaxed break-words text-muted-foreground">
                {program.description}
              </p>
            ) : null}
          </div>
          {canManageProgram ? (
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <Link
                href={`/programs/${program.id}/edit`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <Pencil className="size-4" aria-hidden="true" />
                {t('edit')}
              </Link>
              <form action={setProgramActiveAction}>
                <input type="hidden" name="programId" value={program.id} />
                <input type="hidden" name="active" value={program.active ? 'false' : 'true'} />
                <SubmitButton
                  variant={program.active ? 'ghost' : 'default'}
                  size="sm"
                  pendingChildren={program.active ? t('archiving') : t('reactivating')}
                >
                  {program.active ? t('archive') : t('reactivate')}
                </SubmitButton>
              </form>
            </div>
          ) : null}
        </header>
      </div>

      {offers.length > 0 ? (
        <WaitlistOfferBanner
          offers={offers.map((offer) => ({
            entryId: offer.entryId,
            programId: offer.programId,
            programName: offer.programName,
            memberName: offer.memberName,
            expiresAtIso: offer.expiresAt.toISOString(),
            expiresLabel: dateTime(offer.expiresAt),
          }))}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <CalendarDays className="size-4" aria-hidden="true" />
                </span>
                {t('infoTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('priceLabel')}</dt>
                  <dd className="font-medium tabular-nums">
                    {program.priceCents > 0 ? money(program.priceCents) : tg('priceFree')}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('capacityLabel')}</dt>
                  <dd className="font-medium">
                    {program.capacity === null ? '—' : program.capacity} · {t('enrolledLabel')}:{' '}
                    {detail.enrolledCount}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('coachLabel')}</dt>
                  <dd className="font-medium break-words">{program.coachName ?? ts('noCoach')}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('facilityLabel')}</dt>
                  <dd className="font-medium break-words">
                    {program.facilityName ?? ts('noFacility')}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('horizonLabel')}</dt>
                  <dd className="font-medium">{t('daysValue', { count: horizonDays })}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('cancellationLabel')}</dt>
                  <dd className="font-medium">{t('hoursValue', { count: cancellationHours })}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('offerExpiryLabel')}</dt>
                  <dd className="font-medium">{t('hoursValue', { count: offerHours })}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">{t('waitlistLabel')}</dt>
                  <dd className="font-medium">
                    {program.waitlistEnabled ? t('waitlistEnabled') : t('waitlistDisabled')}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Clock className="size-4" aria-hidden="true" />
                </span>
                {t('scheduleTitle')}
              </CardTitle>
              <CardDescription>{t('sessionsCount', { count: sessions.length })}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noSessions')}</p>
              ) : (
                <ul className="space-y-3">
                  {sessions.map((session) => {
                    const canMark =
                      canManageAttendance ||
                      (ctx.permissions.includes('classes:manage_own') &&
                        session.coachUserId !== null &&
                        session.coachUserId === ctx.user.id);
                    const sessionDate = date(getDateKeyInTimeZone(session.startsAt, timezone));
                    return (
                      <li
                        key={session.id}
                        className="min-w-0 space-y-3 rounded-xl border border-border p-3.5"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-semibold">{sessionDate}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatTimeInTimeZone(session.startsAt, timezone, locale)} –{' '}
                              {formatTimeInTimeZone(session.endsAt, timezone, locale)}
                              {session.facilityName ? ` · ${session.facilityName}` : ''}
                              {session.coachName ? ` · ${session.coachName}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant={session.status === 'scheduled' ? 'success' : 'outline'}>
                              {ts(`sessionStatus.${session.status}`)}
                            </Badge>
                            {session.capacity !== null ? (
                              <Badge variant="outline">
                                {ts('capacityValue', { count: session.capacity })}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        {canMark ? (
                          activeEnrollments.length === 0 ? (
                            <p className="text-xs text-muted-foreground">{t('noRoster')}</p>
                          ) : (
                            <div className="space-y-2">
                              <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                <ClipboardCheck className="size-3.5" aria-hidden="true" />
                                {t('attendanceTitle')}
                              </p>
                              <ul className="space-y-2">
                                {activeEnrollments.map(({ member }) => {
                                  const current = session.attendance[member.memberId];
                                  return (
                                    <li
                                      key={member.memberId}
                                      className="flex min-w-0 flex-col gap-2 rounded-lg bg-muted/30 p-2.5 sm:flex-row sm:items-center sm:justify-between"
                                    >
                                      <span className="min-w-0 text-sm break-words">
                                        {member.fullName}
                                        {current ? (
                                          <span className="ml-2 text-xs text-muted-foreground">
                                            ({ts(`attendance.${current}`)})
                                          </span>
                                        ) : null}
                                      </span>
                                      <form
                                        action={markAttendanceAction}
                                        className="flex shrink-0 flex-wrap gap-1.5"
                                      >
                                        <input type="hidden" name="sessionId" value={session.id} />
                                        <input
                                          type="hidden"
                                          name="memberId"
                                          value={member.memberId}
                                        />
                                        <input type="hidden" name="programId" value={program.id} />
                                        {(['present', 'late', 'absent'] as const).map((status) => (
                                          <SubmitButton
                                            key={status}
                                            type="submit"
                                            name="status"
                                            value={status}
                                            size="sm"
                                            variant={current === status ? 'default' : 'outline'}
                                          >
                                            {status === 'present'
                                              ? t('markPresent')
                                              : status === 'late'
                                                ? t('markLate')
                                                : t('markAbsent')}
                                          </SubmitButton>
                                        ))}
                                      </form>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {t('noAttendancePermission')}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Users className="size-4" aria-hidden="true" />
                </span>
                {t('rosterTitle')}
              </CardTitle>
              <CardDescription>{t('rosterDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {activeEnrollments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noRoster')}</p>
              ) : (
                <ul className="space-y-3">
                  {activeEnrollments.map(({ enrollment, member }) => (
                    <li
                      key={enrollment.id}
                      className="min-w-0 space-y-2 rounded-lg border border-border p-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-words">{member.fullName}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('enrolledOn', { date: date(enrollment.startDate) })} ·{' '}
                          {money(enrollment.priceCents)}
                        </p>
                      </div>
                      <CancelEnrollmentPanel
                        enrollmentId={enrollment.id}
                        programId={program.id}
                        labels={{
                          cancel: t('cancelEnrollment'),
                          cancelling: t('cancellingEnrollment'),
                          reason: t('cancelReason'),
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {canEnroll ? (
                <div className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-3.5">
                  <div className="space-y-1">
                    <p className="text-sm font-medium">{t('enrollTitle')}</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t('enrollDescription')}
                    </p>
                  </div>
                  <ProgramEnrollForm
                    programId={program.id}
                    members={memberOptions}
                    canOverride={canOverride}
                  />
                  {canOverride ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t('overrideHelp')}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('noEnrollPermission')}</p>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{t('waitlistTitle')}</CardTitle>
              <CardDescription>
                {program.waitlistEnabled ? t('waitlistEnabled') : t('waitlistDisabled')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {waitlist.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noWaitlist')}</p>
              ) : (
                <ul className="space-y-2.5">
                  {waitlist.map(({ entry, member }) => (
                    <li
                      key={entry.id}
                      className="min-w-0 space-y-1.5 rounded-lg border border-border p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 text-sm font-medium break-words">
                          {entry.position}. {member.fullName}
                        </p>
                        <Badge variant={entry.status === 'offered' ? 'accent' : 'secondary'}>
                          {ts(`waitlistStatus.${entry.status}`)}
                        </Badge>
                      </div>
                      {entry.status === 'offered' && entry.offerExpiresAt ? (
                        <p className="text-xs text-muted-foreground">
                          {t('offeredUntil', { date: dateTime(entry.offerExpiresAt) })}
                        </p>
                      ) : null}
                      {canEnroll ? (
                        <LeaveWaitlistButton
                          entryId={entry.id}
                          programId={program.id}
                          label={t('removeFromWaitlist')}
                          pendingLabel={t('removing')}
                        />
                      ) : null}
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
