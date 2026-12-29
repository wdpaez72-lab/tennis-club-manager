import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone, formatTimeInTimeZone, getDateKeyInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { isValidDateOnly, isUuid } from '@/lib/validation';
import { hasClubWideMemberScope, listMembers } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listFacilities } from '@/modules/scheduling/facilities';
import { listBookings } from '@/modules/scheduling/bookings';
import { BOOKING_STATUSES } from '@/modules/scheduling/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { CancelBookingPanel } from '@/components/scheduling/scheduling-forms';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Bookings');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    memberId?: string | string[];
    facilityId?: string | string[];
    status?: string | string[];
    from?: string | string[];
    to?: string | string[];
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
  if (!ctx.permissions.includes('bookings:view') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, ts, sp] = await Promise.all([
    getTranslations('Bookings'),
    getTranslations('Scheduling'),
    searchParams,
  ]);
  const memberParam = first(sp.memberId);
  const memberId = isUuid(memberParam) ? memberParam : undefined;
  const facilityParam = first(sp.facilityId);
  const facilityId = isUuid(facilityParam) ? facilityParam : undefined;
  const statusParam = first(sp.status);
  const status = (BOOKING_STATUSES as readonly string[]).includes(statusParam)
    ? statusParam
    : undefined;
  const fromParam = first(sp.from);
  const from = isValidDateOnly(fromParam) ? fromParam : undefined;
  const toParam = first(sp.to);
  const to = isValidDateOnly(toParam) ? toParam : undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const [result, membersPage, facilities] = await Promise.all([
    listBookings(ctx, { memberId, facilityId, status, from, to }, { page, pageSize: 20 }),
    listMembers(ctx, {}, { pageSize: 100 }),
    listFacilities(ctx, { status: 'active' }),
  ]);
  const canCancel =
    ctx.permissions.includes('bookings:manage') ||
    ctx.permissions.includes('bookings:book_for_members');
  const canOverride = ctx.permissions.includes('bookings:override');
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const money = (cents: number) => formatMoney(cents, { locale, currency: rawCurrency || 'COP' });
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (memberId) params.set('memberId', memberId);
    if (facilityId) params.set('facilityId', facilityId);
    if (status) params.set('status', status);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/bookings?${query}` : '/bookings';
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
          <Link href="/calendar" className={buttonVariants({ variant: 'outline' })}>
            {t('viewCalendar')}
          </Link>
          <Link href={`/bookings/new${from ? `?date=${from}` : ''}`} className={buttonVariants()}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newBooking')}
          </Link>
        </div>
      </header>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,10rem)_minmax(0,9rem)_minmax(0,9rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="bookings-member">{t('memberLabel')}</Label>
              <Select id="bookings-member" name="memberId" defaultValue={memberId ?? ''}>
                <option value="">{t('allMembers')}</option>
                {membersPage.items.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.fullName}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="bookings-facility">{t('facilityLabel')}</Label>
              <Select id="bookings-facility" name="facilityId" defaultValue={facilityId ?? ''}>
                <option value="">{t('allFacilities')}</option>
                {facilities.map((facility) => (
                  <option key={facility.id} value={facility.id}>
                    {facility.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="bookings-status">{t('statusLabel')}</Label>
              <Select id="bookings-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                {BOOKING_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {ts(`bookingStatus.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="bookings-from">{t('columns.date')}</Label>
              <Input id="bookings-from" name="from" type="date" defaultValue={from ?? ''} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="bookings-to" className="text-xs">
                {t('filterSubmit')}
              </Label>
              <Input id="bookings-to" name="to" type="date" defaultValue={to ?? ''} />
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {memberId || facilityId || status || from || to ? (
                <Link href="/bookings" className={buttonVariants({ variant: 'ghost' })}>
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
            {t('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((booking) => (
              <li key={booking.id}>
                <Card className="min-w-0">
                  <CardContent className="space-y-3 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1.5">
                        <p className="text-sm font-semibold">
                          {formatDateOnly(getDateKeyInTimeZone(booking.startsAt, timezone), locale)}{' '}
                          · {formatTimeInTimeZone(booking.startsAt, timezone, locale)} –{' '}
                          {formatTimeInTimeZone(booking.endsAt, timezone, locale)}
                        </p>
                        <p className="text-sm break-words text-muted-foreground">
                          {booking.memberName} · {booking.facilityName}
                          {booking.coachName ? ` · ${booking.coachName}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant="secondary">{ts(`bookingKind.${booking.kind}`)}</Badge>
                          <Badge variant={booking.status === 'scheduled' ? 'success' : 'outline'}>
                            {ts(`bookingStatus.${booking.status}`)}
                          </Badge>
                          {booking.lateCancellation ? (
                            <Badge variant="destructive">{t('lateBadge')}</Badge>
                          ) : null}
                        </div>
                      </div>
                      <div className="shrink-0 sm:text-right">
                        <p className="text-base font-semibold tabular-nums">
                          {money(booking.priceCents)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateTimeInTimeZone(booking.createdAt, timezone, locale)}
                        </p>
                      </div>
                    </div>
                    {booking.status === 'scheduled' && canCancel ? (
                      <CancelBookingPanel
                        bookingId={booking.id}
                        memberId={booking.memberId}
                        canOverride={canOverride}
                        cancellationHours={ctx.settings.cancellationWindowHours}
                      />
                    ) : null}
                    {booking.notes ? (
                      <p className="text-xs break-words text-muted-foreground">{booking.notes}</p>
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
