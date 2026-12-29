import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  Ban,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Plus,
  UserRound,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone, formatTimeInTimeZone, getDateKeyInTimeZone } from '@/lib/dates';
import { isValidDateOnly, isUuid } from '@/lib/validation';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listCoaches } from '@/modules/scheduling/access';
import { getCalendar } from '@/modules/scheduling/calendar';
import { listFacilities } from '@/modules/scheduling/facilities';
import { listWaitlistOffersForScope } from '@/modules/scheduling/enrollments';
import { cancelStaffBlockAction } from '@/modules/scheduling/actions';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { CancelBookingPanel } from '@/components/scheduling/scheduling-forms';
import { StaffBlockForm } from '@/components/scheduling/staff-block-form';
import { WaitlistOfferBanner } from '@/components/scheduling/waitlist-offer-banner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('CalendarPage');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    date?: string | string[];
    view?: string | string[];
    facilityId?: string | string[];
    coachUserId?: string | string[];
    created?: string | string[];
  }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('bookings:view')) return <ForbiddenCard />;
  const clubWide = hasClubWideMemberScope(ctx);
  const [t, ts, tp, tc, sp] = await Promise.all([
    getTranslations('CalendarPage'),
    getTranslations('Scheduling'),
    getTranslations('Programs'),
    getTranslations('Classes'),
    searchParams,
  ]);
  const { locale, timezone } = ctx.settings;
  const today = getDateKeyInTimeZone(new Date(), timezone);
  const requestedDate = first(sp.date);
  const date = isValidDateOnly(requestedDate) ? requestedDate : today;
  const view = first(sp.view) === 'week' ? 'week' : 'day';
  const facilityParam = first(sp.facilityId);
  const facilityId = isUuid(facilityParam) ? facilityParam : undefined;
  const coachParam = first(sp.coachUserId).trim();
  const coachUserId = coachParam || undefined;
  const from = date;
  const to = view === 'week' ? addDaysToDateOnly(date, 6) : date;

  const [calendar, facilities, coaches, offers] = await Promise.all([
    getCalendar(ctx, { from, to, facilityId, coachUserId }),
    listFacilities(ctx, { status: 'active' }),
    listCoaches(ctx.organizationId),
    listWaitlistOffersForScope(ctx),
  ]);

  const canBlock = clubWide && ctx.permissions.includes('bookings:block');
  const canBook =
    (clubWide &&
      (ctx.permissions.includes('bookings:manage') ||
        ctx.permissions.includes('bookings:book_for_members'))) ||
    ctx.permissions.includes('bookings:self');
  const canCancelAny =
    clubWide &&
    (ctx.permissions.includes('bookings:manage') ||
      ctx.permissions.includes('bookings:book_for_members'));
  const canSelfCancel = !clubWide && ctx.permissions.includes('bookings:self');
  const canOverrideCancel = clubWide && ctx.permissions.includes('bookings:override');
  const canSeePrograms = clubWide && ctx.permissions.includes('classes:view');
  const isCoach = ctx.roles.includes('coach');

  const hrefFor = (overrides: {
    date?: string;
    view?: string;
    facilityId?: string | null;
    coachUserId?: string | null;
  }) => {
    const params = new URLSearchParams();
    params.set('date', overrides.date ?? date);
    params.set('view', overrides.view ?? view);
    const fac = overrides.facilityId === undefined ? facilityId : overrides.facilityId;
    const coach = overrides.coachUserId === undefined ? coachUserId : overrides.coachUserId;
    if (fac) params.set('facilityId', fac);
    if (coach) params.set('coachUserId', coach);
    return `/calendar?${params.toString()}`;
  };

  const step = view === 'week' ? 7 : 1;
  const prevDate = addDaysToDateOnly(date, -step);
  const nextDate = addDaysToDateOnly(date, step);
  const dayKeys =
    view === 'week'
      ? Array.from({ length: 7 }, (_, index) => addDaysToDateOnly(date, index))
      : [date];
  const eventsByDay = new Map<string, typeof calendar.events>();
  for (const event of calendar.events) {
    const key = getDateKeyInTimeZone(event.startsAt, timezone);
    const list = eventsByDay.get(key) ?? [];
    list.push(event);
    eventsByDay.set(key, list);
  }
  const dayHeading = (day: string) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(`${day}T12:00:00Z`));

  const kindLabel = (event: (typeof calendar.events)[number]) => {
    if (event.type === 'session') return ts(`programKind.${event.kind}`);
    if (event.type === 'booking') return ts(`bookingKind.${event.kind}`);
    return t('staffBlockKind');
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
        <div className="flex flex-wrap gap-2">
          {canBook ? (
            <Link
              href={`/bookings/new?date=${date}`}
              className={buttonVariants({ className: 'w-fit shrink-0' })}
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('newBooking')}
            </Link>
          ) : null}
          {clubWide ? (
            <Link
              href="/bookings"
              className={buttonVariants({ variant: 'outline', className: 'w-fit shrink-0' })}
            >
              {t('bookingsList')}
            </Link>
          ) : null}
        </div>
      </header>

      {first(sp.created) === '1' ? (
        <Alert variant="success" role="status">
          <AlertDescription>{t('createdSuccess')}</AlertDescription>
        </Alert>
      ) : null}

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
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Link
                href={hrefFor({ date: prevDate })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
                aria-label={t('prev')}
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href={hrefFor({ date: today })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                {t('today')}
              </Link>
              <Link
                href={hrefFor({ date: nextDate })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
                aria-label={t('next')}
              >
                <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="flex items-center gap-1.5">
              <Link
                href={hrefFor({ view: 'day' })}
                className={buttonVariants({
                  variant: view === 'day' ? 'default' : 'outline',
                  size: 'sm',
                })}
                aria-current={view === 'day' ? 'page' : undefined}
              >
                {t('viewDay')}
              </Link>
              <Link
                href={hrefFor({ view: 'week' })}
                className={buttonVariants({
                  variant: view === 'week' ? 'default' : 'outline',
                  size: 'sm',
                })}
                aria-current={view === 'week' ? 'page' : undefined}
              >
                {t('viewWeek')}
              </Link>
            </div>
          </div>

          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <input type="hidden" name="view" value={view} />
            <div className="min-w-0 space-y-2">
              <Label htmlFor="calendar-date">{t('dateLabel')}</Label>
              <input
                id="calendar-date"
                name="date"
                type="date"
                defaultValue={date}
                className="flex h-10 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm"
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="calendar-facility">{t('facilityFilter')}</Label>
              <Select id="calendar-facility" name="facilityId" defaultValue={facilityId ?? ''}>
                <option value="">{t('allFacilities')}</option>
                {facilities.map((facility) => (
                  <option key={facility.id} value={facility.id}>
                    {facility.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="calendar-coach">{t('coachFilter')}</Label>
              <Select id="calendar-coach" name="coachUserId" defaultValue={coachUserId ?? ''}>
                <option value="">{t('allCoaches')}</option>
                {coaches.map((coach) => (
                  <option key={coach.id} value={coach.id}>
                    {coach.name}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
          </form>
        </CardContent>
      </Card>

      {calendar.events.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <CalendarDays className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t('noEvents')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {dayKeys.map((day) => {
            const dayEvents = eventsByDay.get(day) ?? [];
            if (dayEvents.length === 0) return null;
            return (
              <section key={day} className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-semibold first-letter:uppercase">
                    {dayHeading(day)}
                  </h2>
                  <span className="text-xs text-muted-foreground">
                    {t('eventsCount', { count: dayEvents.length })}
                  </span>
                </div>
                <ul className="space-y-3">
                  {dayEvents.map((event) => {
                    const isBlock = event.type === 'staff_block';
                    const isSession = event.type === 'session';
                    const border = isBlock
                      ? 'border-l-amber-500'
                      : isSession
                        ? 'border-l-emerald-600'
                        : 'border-l-sky-600';
                    const canCancelBooking = canCancelAny || canSelfCancel;
                    return (
                      <li key={`${event.type}-${event.id}`}>
                        <Card className={`min-w-0 border-l-4 ${border}`}>
                          <CardContent className="space-y-3 p-4">
                            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0 space-y-1.5">
                                <p className="text-sm font-semibold tabular-nums">
                                  {formatTimeInTimeZone(event.startsAt, timezone, locale)} –{' '}
                                  {formatTimeInTimeZone(event.endsAt, timezone, locale)}
                                </p>
                                <p className="text-base font-semibold break-words">{event.title}</p>
                                <div className="flex flex-wrap gap-1.5">
                                  <Badge
                                    variant={
                                      isBlock ? 'accent' : isSession ? 'secondary' : 'default'
                                    }
                                  >
                                    {kindLabel(event)}
                                  </Badge>
                                  {isSession ? (
                                    <Badge
                                      variant={event.status === 'scheduled' ? 'success' : 'outline'}
                                    >
                                      {ts(`sessionStatus.${event.status}`)}
                                    </Badge>
                                  ) : null}
                                  {event.type === 'booking' ? (
                                    <Badge
                                      variant={event.status === 'scheduled' ? 'success' : 'outline'}
                                    >
                                      {ts(`bookingStatus.${event.status}`)}
                                    </Badge>
                                  ) : null}
                                </div>
                              </div>
                              {isSession && event.programId ? (
                                <Link
                                  href={
                                    canSeePrograms || isCoach
                                      ? `/programs/${event.programId}`
                                      : `/classes/${event.programId}`
                                  }
                                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                                >
                                  {canSeePrograms || isCoach ? tp('viewDetail') : tc('viewDetail')}
                                </Link>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                              {event.facilityName ? (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                                  {event.facilityName}
                                </span>
                              ) : null}
                              {event.coachName ? (
                                <span className="inline-flex items-center gap-1">
                                  <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                                  {event.coachName}
                                </span>
                              ) : null}
                              {event.memberName ? (
                                <span className="inline-flex items-center gap-1">
                                  <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                                  {event.memberName}
                                </span>
                              ) : null}
                            </div>
                            {event.type === 'booking' &&
                            canCancelBooking &&
                            event.status === 'scheduled' ? (
                              <CancelBookingPanel
                                bookingId={event.id}
                                memberId={event.memberId ?? undefined}
                                canOverride={canOverrideCancel}
                                cancellationHours={ctx.settings.cancellationWindowHours}
                              />
                            ) : null}
                            {isBlock && canBlock ? (
                              <form action={cancelStaffBlockAction}>
                                <input type="hidden" name="blockId" value={event.id} />
                                <SubmitButton variant="outline" size="sm">
                                  <Ban className="size-4" aria-hidden="true" />
                                  {t('cancelBlock')}
                                </SubmitButton>
                              </form>
                            ) : null}
                          </CardContent>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {canBlock ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{t('blockTitle')}</CardTitle>
            <CardDescription>{t('blockDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <StaffBlockForm
              facilities={facilities.map((facility) => ({ id: facility.id, label: facility.name }))}
              coaches={coaches.map((coach) => ({ id: coach.id, label: coach.name }))}
              defaultDate={date}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
