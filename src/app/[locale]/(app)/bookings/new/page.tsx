import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { isValidDateOnly } from '@/lib/validation';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope, listMembers } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listFacilities } from '@/modules/scheduling/facilities';
import { listPrivateLessonPrograms } from '@/modules/scheduling/programs';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NewBookingForm } from '@/components/scheduling/booking-form';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('NewBooking');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function NewBookingPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const clubWide = hasClubWideMemberScope(ctx);
  const canBook =
    (clubWide &&
      (ctx.permissions.includes('bookings:manage') ||
        ctx.permissions.includes('bookings:book_for_members'))) ||
    ctx.permissions.includes('bookings:self');
  if (!ctx.permissions.includes('bookings:view') || !canBook) return <ForbiddenCard />;

  const [t, ts, sp, membersPage, facilities, programs] = await Promise.all([
    getTranslations('NewBooking'),
    getTranslations('Scheduling'),
    searchParams,
    listMembers(ctx, { status: 'active' }, { pageSize: 100 }),
    listFacilities(ctx, { status: 'active' }),
    listPrivateLessonPrograms(ctx),
  ]);
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const today = getDateKeyInTimeZone(new Date(), timezone);
  const requestedDate = first(sp.date);
  const defaultDate = isValidDateOnly(requestedDate) ? requestedDate : today;
  const canOverride = clubWide && ctx.permissions.includes('bookings:override');

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href={`/calendar?date=${defaultDate}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToCalendar')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <NewBookingForm
            members={membersPage.items.map((member) => ({ id: member.id, label: member.fullName }))}
            programs={programs.map((program) => ({
              id: program.id,
              label: `${program.name} · ${money(program.priceCents)}${program.coachName ? ` · ${program.coachName}` : ''}${program.facilityName ? ` · ${program.facilityName}` : ''}`,
            }))}
            facilities={facilities.map((facility) => ({
              id: facility.id,
              label: `${facility.name} · ${ts(`facilityType.${facility.facilityType}`)} · ${money(facility.hourlyFeeCents)} / h`,
            }))}
            timezone={timezone}
            defaultDate={defaultDate}
            defaultDuration={ctx.settings.slotMinutes}
            canOverride={canOverride}
          />
        </CardContent>
      </Card>
    </div>
  );
}
