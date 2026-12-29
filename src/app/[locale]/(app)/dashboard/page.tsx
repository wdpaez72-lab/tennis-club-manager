import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  ArrowRight,
  BarChart3,
  Bell,
  BellRing,
  BookPlus,
  Building2,
  CalendarDays,
  CalendarPlus,
  Clock,
  Coins,
  CreditCard,
  FileText,
  Globe,
  GraduationCap,
  IdCard,
  Languages,
  ListChecks,
  Mail,
  ReceiptText,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import {
  formatDateTimeInTimeZone,
  formatLongDateInTimeZone,
  formatTimeInTimeZone,
  getHourInTimeZone,
} from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { hasClubWideMemberScope, listAccessibleMembers } from '@/modules/members/service';
import { getDashboardData } from '@/modules/dashboard/service';
import type { CalendarEvent } from '@/modules/scheduling/calendar';
import { InvoiceStatusBadge, PaymentStatusBadge } from '@/components/billing/status-badges';
import { WaitlistOfferBanner } from '@/components/scheduling/waitlist-offer-banner';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Dashboard');
  return { title: t('metaTitle') };
}

function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </dt>
      <dd className="text-right text-sm font-medium break-words">{value}</dd>
    </div>
  );
}

function StatBlock({
  icon: Icon,
  label,
  value,
  hint,
  tone = 'default',
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'positive' | 'negative';
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-1.5 p-4">
        <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:text-sm">
          <Icon
            className={
              tone === 'positive'
                ? 'size-4 shrink-0 text-success'
                : tone === 'negative'
                  ? 'size-4 shrink-0 text-destructive'
                  : 'size-4 shrink-0 text-primary'
            }
            aria-hidden="true"
          />
          <span className="min-w-0">{label}</span>
        </p>
        <p
          className={
            tone === 'negative'
              ? 'text-lg font-semibold tabular-nums text-destructive sm:text-xl'
              : 'text-lg font-semibold tabular-nums sm:text-xl'
          }
        >
          {value}
        </p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function EventList({
  events,
  empty,
  showMember = false,
  timezone,
  locale,
  eventKindLabel,
}: {
  events: CalendarEvent[];
  empty: string;
  showMember?: boolean;
  timezone: string;
  locale: string;
  eventKindLabel: (event: CalendarEvent) => string;
}) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="space-y-2.5">
      {events.map((event) => (
        <li
          key={`${event.type}-${event.id}`}
          className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-muted/20 px-3.5 py-3"
        >
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <p className="min-w-0 text-sm font-semibold break-words">{event.title}</p>
            <p className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {formatTimeInTimeZone(event.startsAt, timezone, locale)} –{' '}
              {formatTimeInTimeZone(event.endsAt, timezone, locale)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Badge
              variant={
                event.type === 'session'
                  ? 'secondary'
                  : event.type === 'booking'
                    ? 'default'
                    : 'accent'
              }
            >
              {eventKindLabel(event)}
            </Badge>
            {event.facilityName ? <span className="break-words">{event.facilityName}</span> : null}
            {event.coachName ? <span className="break-words">{event.coachName}</span> : null}
            {showMember && event.memberName ? (
              <span className="break-words">{event.memberName}</span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function DashboardPage() {
  const ctx = await requirePageOrgContext();
  const [t, td, tcal, ts, tb, tp, tr, troles] = await Promise.all([
    getTranslations('Home'),
    getTranslations('Dashboard'),
    getTranslations('CalendarPage'),
    getTranslations('Scheduling'),
    getTranslations('Billing'),
    getTranslations('Payments'),
    getTranslations('Reports'),
    getTranslations('Roles'),
  ]);

  const { settings, user } = ctx;
  const now = new Date();
  const hour = getHourInTimeZone(now, settings.timezone);
  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const greeting =
    hour < 12
      ? td('greetingMorning', { name: firstName })
      : hour < 19
        ? td('greetingAfternoon', { name: firstName })
        : td('greetingEvening', { name: firstName });
  const dateLabel = formatLongDateInTimeZone(now, settings.timezone, settings.locale);
  const { locale, timezone } = settings;
  const currency = settings.currency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const roleLabels = ctx.roles.map((role) => troles(role));
  const sportLabels = settings.enabledSports.map((key) =>
    key === 'tennis' ? td('sportTennis') : key,
  );
  const can = (permission: Parameters<typeof ctx.permissions.includes>[0]) =>
    ctx.permissions.includes(permission);
  const clubWide = hasClubWideMemberScope(ctx);
  const canViewReports = can('reports:view');

  const data = await getDashboardData(ctx);
  const portal = ctx.roles.includes('member') ? await listAccessibleMembers(ctx) : null;

  const quickActions: Array<{ href: string; label: string; icon: LucideIcon }> = [];
  if (clubWide && can('members:manage')) {
    quickActions.push({ href: '/members/new', label: t('quickNewMember'), icon: UserPlus });
  }
  if (clubWide && (can('invitations:invite_members') || can('invitations:invite_staff'))) {
    quickActions.push({ href: '/invitations', label: t('quickInvitations'), icon: Mail });
  }
  if (clubWide && (can('bookings:manage') || can('bookings:book_for_members'))) {
    quickActions.push({ href: '/bookings/new', label: t('quickNewBooking'), icon: CalendarPlus });
  }
  if (clubWide && can('bookings:block')) {
    quickActions.push({ href: '/calendar', label: t('quickBlock'), icon: CalendarDays });
  }
  if (clubWide && can('classes:manage')) {
    quickActions.push({ href: '/programs/new', label: t('quickNewProgram'), icon: BookPlus });
  }
  if (clubWide && can('payments:record')) {
    quickActions.push({ href: '/payments', label: t('quickRecordPayment'), icon: CreditCard });
  }
  if (clubWide && can('invoices:view')) {
    quickActions.push({ href: '/invoices', label: t('quickInvoices'), icon: FileText });
  }
  if (clubWide && can('expenses:manage')) {
    quickActions.push({ href: '/expenses/new', label: t('quickNewExpense'), icon: ReceiptText });
  }
  if (clubWide && canViewReports) {
    quickActions.push({ href: '/reports', label: t('quickReports'), icon: BarChart3 });
  }
  if (!clubWide && can('bookings:view')) {
    quickActions.push({ href: '/calendar', label: t('quickCalendar'), icon: CalendarDays });
  }
  if (ctx.roles.includes('member') && can('enrollments:self')) {
    quickActions.push({ href: '/classes', label: t('quickClasses'), icon: GraduationCap });
  }
  if (portal) {
    quickActions.push({ href: '/profile', label: t('quickProfile'), icon: UserRound });
  }

  const eventKindLabel = (event: CalendarEvent) => {
    if (event.type === 'session') return ts(`programKind.${event.kind}`);
    if (event.type === 'booking') return ts(`bookingKind.${event.kind}`);
    return tcal('staffBlockKind');
  };

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          <span>{td('todayIs', { date: dateLabel })}</span>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          {greeting}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {td('subtitle')}
        </p>
      </header>

      {data.member && data.member.offers.length > 0 ? (
        <WaitlistOfferBanner
          offers={data.member.offers.map((offer) => ({
            entryId: offer.entryId,
            programId: offer.programId,
            programName: offer.programName,
            memberName: offer.memberName,
            expiresAtIso: offer.expiresAt.toISOString(),
            expiresLabel: formatDateTimeInTimeZone(offer.expiresAt, timezone, locale),
          }))}
        />
      ) : null}

      {quickActions.length > 0 ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-base">{t('quickActionsTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {quickActions.map((action) => {
                const Icon = action.icon;
                return (
                  <Link
                    key={`${action.href}-${action.label}`}
                    href={action.href}
                    className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-3 text-sm font-medium shadow-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 break-words">{action.label}</span>
                  </Link>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {portal ? (
        <Card className="min-w-0 border-primary/25 bg-primary/[0.03]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <IdCard className="size-4" aria-hidden="true" />
              </span>
              {td('portalCardTitle')}
            </CardTitle>
            <CardDescription>{td('portalCardDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1.5 text-sm">
              <p className="font-medium">
                {portal.self ? td('portalAccountLinked') : td('portalAccountMissing')}
              </p>
              <p className="text-muted-foreground">
                {td('portalFamilyCount', { count: portal.juniors.length })}
              </p>
            </div>
            <Link
              href="/profile"
              className={buttonVariants({ className: 'w-fit shrink-0 sm:w-auto' })}
            >
              {td('portalProfileLink')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {data.finance ? (
        <section aria-labelledby="home-finance" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="home-finance" className="text-lg font-semibold tracking-tight">
              {t('financeTitle')}
            </h2>
            <div className="flex flex-wrap gap-2">
              {canViewReports ? (
                <Link
                  href="/reports"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <BarChart3 className="size-4" aria-hidden="true" />
                  {t('quickReports')}
                </Link>
              ) : null}
              {clubWide && can('invoices:view') ? (
                <Link href="/payments" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                  {t('viewAllPayments')}
                </Link>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
            <StatBlock
              icon={Wallet}
              label={t('outstandingLabel')}
              value={money(data.finance.outstandingCents)}
              hint={
                data.finance.nextDueDate
                  ? `${t('openInvoices')}: ${data.finance.openInvoicesCount} · ${t('nextDue')}: ${formatDateOnly(data.finance.nextDueDate, locale)}`
                  : `${t('openInvoices')}: ${data.finance.openInvoicesCount}`
              }
            />
            <StatBlock
              icon={TrendingDown}
              label={t('overdueLabel')}
              value={money(data.finance.overdueCents)}
              hint={t('overdueInvoices', { count: data.finance.overdueCount })}
              tone={data.finance.overdueCents > 0 ? 'negative' : 'default'}
            />
            <StatBlock
              icon={TrendingUp}
              label={t('collectedMonth')}
              value={money(data.finance.collectedThisMonthCents)}
              tone="positive"
            />
            {data.finance.expensesThisMonthCents !== null ? (
              <StatBlock
                icon={ReceiptText}
                label={t('expensesMonth')}
                value={money(data.finance.expensesThisMonthCents)}
                tone={data.finance.expensesThisMonthCents > 0 ? 'negative' : 'default'}
              />
            ) : null}
            <StatBlock
              icon={CreditCard}
              label={t('pendingTransfers')}
              value={String(data.finance.pendingTransfersCount)}
              tone={data.finance.pendingTransfersCount > 0 ? 'negative' : 'default'}
            />
            <StatBlock
              icon={BellRing}
              label={t('wompiReview')}
              value={String(data.finance.wompiReviewCount)}
              tone={data.finance.wompiReviewCount > 0 ? 'negative' : 'default'}
            />
          </div>

          {data.finance.wompiReviewCount > 0 || data.finance.pendingTransfersCount > 0 ? (
            <Card className="min-w-0 border-amber-500/40 bg-amber-50/60 dark:bg-amber-950/20">
              <CardContent className="flex flex-col gap-2 p-4 text-sm">
                {data.finance.wompiReviewCount > 0 ? (
                  can('payments:reconcile') ? (
                    <Link
                      href="/payments/wompi"
                      className="inline-flex items-center gap-2 font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      <BellRing className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t('overviewPendingReview', { count: data.finance.wompiReviewCount })}
                      </span>
                      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                    </Link>
                  ) : (
                    <p className="inline-flex items-center gap-2 font-medium">
                      <BellRing className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t('overviewPendingReview', { count: data.finance.wompiReviewCount })}
                      </span>
                    </p>
                  )
                ) : null}
                {data.finance.pendingTransfersCount > 0 ? (
                  can('payments:reconcile') ? (
                    <Link
                      href="/payments?status=pending&method=bank_transfer"
                      className="inline-flex items-center gap-2 font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      <CreditCard className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t('overviewPendingTransfers', {
                          count: data.finance.pendingTransfersCount,
                        })}
                      </span>
                      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                    </Link>
                  ) : (
                    <p className="inline-flex items-center gap-2 font-medium">
                      <CreditCard className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t('overviewPendingTransfers', {
                          count: data.finance.pendingTransfersCount,
                        })}
                      </span>
                    </p>
                  )
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-base">{t('recentPaymentsTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.finance.recentPayments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noRecentPayments')}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.finance.recentPayments.map((payment) => (
                    <li
                      key={payment.id}
                      className="flex min-w-0 flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium break-words">{payment.memberName}</p>
                        <p className="text-xs text-muted-foreground">
                          {payment.receiptNumber ?? tp('receiptPending')} ·{' '}
                          {tb(`paymentMethod.${payment.method}`)}
                          {payment.paidAt
                            ? ` · ${formatDateTimeInTimeZone(payment.paidAt, timezone, locale)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                        <PaymentStatusBadge status={payment.status} />
                        <span className="text-sm font-semibold tabular-nums">
                          {money(payment.amountCents)}
                        </span>
                        {payment.invoiceId ? (
                          <Link
                            href={`/invoices/${payment.invoiceId}`}
                            className="text-xs text-primary underline-offset-4 hover:underline"
                          >
                            {t('viewInvoice')}
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </section>
      ) : null}

      {data.coach ? (
        <section aria-labelledby="home-coach" className="min-w-0 space-y-3">
          <h2
            id="home-coach"
            className="flex items-center gap-2 text-lg font-semibold tracking-tight"
          >
            <GraduationCap className="size-5 shrink-0 text-primary" aria-hidden="true" />
            {t('coachTitle')}
          </h2>
          {data.coach.todaySessions.length === 0 && data.coach.upcomingSessions.length === 0 ? (
            <Card>
              <CardContent className="py-6 text-sm text-muted-foreground">
                {t('noCoachSessions')}
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="text-base">{t('coachTitle')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <EventList
                    events={data.coach.todaySessions}
                    empty={t('noCoachSessions')}
                    timezone={timezone}
                    locale={locale}
                    eventKindLabel={eventKindLabel}
                  />
                </CardContent>
              </Card>
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="text-base">{t('coachUpcomingTitle')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <EventList
                    events={data.coach.upcomingSessions}
                    empty={t('noCoachSessions')}
                    timezone={timezone}
                    locale={locale}
                    eventKindLabel={eventKindLabel}
                  />
                </CardContent>
              </Card>
            </div>
          )}
        </section>
      ) : null}

      {data.member ? (
        <section aria-labelledby="home-member" className="min-w-0 space-y-3">
          <div className="min-w-0 space-y-1">
            <h2 id="home-member" className="text-lg font-semibold tracking-tight">
              {t('memberTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('memberSubtitle')}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
            <StatBlock
              icon={Wallet}
              label={t('outstandingBalance')}
              value={money(data.member.outstandingCents)}
              tone={data.member.outstandingCents > 0 ? 'negative' : 'default'}
            />
            <StatBlock
              icon={Coins}
              label={t('creditBalance')}
              value={money(data.member.creditCents)}
              tone={data.member.creditCents > 0 ? 'positive' : 'default'}
            />
            <StatBlock
              icon={CalendarDays}
              label={t('nextPaymentDue')}
              value={
                data.member.nextDueDate ? formatDateOnly(data.member.nextDueDate, locale) : '—'
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base">{t('unpaidInvoicesTitle')}</CardTitle>
                {data.member.unpaidInvoices.length > 0 && can('invoices:pay') ? (
                  <Link
                    href="/invoices"
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    {t('quickPayOnline')}
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                ) : null}
              </CardHeader>
              <CardContent>
                {data.member.unpaidInvoices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noUnpaid')}</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.member.unpaidInvoices.map((invoice) => (
                      <li
                        key={invoice.id}
                        className="flex min-w-0 flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium break-words">
                            {invoice.number} · {invoice.memberName}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {tr('dueDate')}: {formatDateOnly(invoice.dueDate, locale)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                          <InvoiceStatusBadge status={invoice.status} />
                          <span className="text-sm font-semibold tabular-nums">
                            {money(invoice.balanceCents)}
                          </span>
                          <Link
                            href={`/invoices/${invoice.id}`}
                            className="text-xs text-primary underline-offset-4 hover:underline"
                          >
                            {t('viewInvoice')}
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Bell className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  {t('notificationsTitle')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t('notificationsPlaceholder')}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base">{t('upcomingSessionsTitle')}</CardTitle>
                <Link href="/classes" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                  {t('quickClasses')}
                </Link>
              </CardHeader>
              <CardContent>
                <EventList
                  events={data.member.upcomingSessions}
                  empty={t('noUpcomingSessions')}
                  showMember
                  timezone={timezone}
                  locale={locale}
                  eventKindLabel={eventKindLabel}
                />
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base">{t('upcomingBookingsTitle')}</CardTitle>
                <Link href="/calendar" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                  {t('quickCalendar')}
                </Link>
              </CardHeader>
              <CardContent>
                <EventList
                  events={data.member.upcomingBookings}
                  empty={t('noUpcomingBookings')}
                  showMember
                  timezone={timezone}
                  locale={locale}
                  eventKindLabel={eventKindLabel}
                />
              </CardContent>
            </Card>
          </div>
        </section>
      ) : null}

      {clubWide && can('bookings:view') ? (
        <section aria-labelledby="home-today" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <h2 id="home-today" className="text-lg font-semibold tracking-tight">
                {t('todayTitle')}
              </h2>
              <p className="text-sm text-muted-foreground">{t('todaySubtitle')}</p>
            </div>
            <Link href="/calendar" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <CalendarDays className="size-4" aria-hidden="true" />
              {t('quickCalendar')}
            </Link>
          </div>
          <Card className="min-w-0">
            <CardContent className="p-4 sm:p-5">
              <EventList
                events={data.todayEvents}
                empty={t('noToday')}
                showMember
                timezone={timezone}
                locale={locale}
                eventKindLabel={eventKindLabel}
              />
            </CardContent>
          </Card>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 lg:gap-6">
        {data.operations ? (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <ListChecks className="size-4" aria-hidden="true" />
                </span>
                {t('operationsTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Users className="size-4 shrink-0" aria-hidden="true" />
                    <span>{t('activeMembers')}</span>
                  </dt>
                  <dd className="text-sm font-semibold tabular-nums">
                    {data.operations.activeMembersCount}
                  </dd>
                </div>
                {data.operations.pendingInvitationsCount !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Mail className="size-4 shrink-0" aria-hidden="true" />
                      <span>{t('pendingInvitations')}</span>
                    </dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      {data.operations.pendingInvitationsCount}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </CardContent>
          </Card>
        ) : null}

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                <Building2 className="size-4" aria-hidden="true" />
              </span>
              {td('orgCardTitle')}
            </CardTitle>
            <CardDescription className="break-words">{ctx.organization.name}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="space-y-3">
              <InfoRow icon={Languages} label={td('localeLabel')} value={settings.locale} />
              <InfoRow icon={Coins} label={td('currencyLabel')} value={settings.currency} />
              <InfoRow icon={Globe} label={td('timezoneLabel')} value={settings.timezone} />
              <InfoRow
                icon={Users}
                label={td('sportsLabel')}
                value={
                  <span className="inline-flex flex-wrap justify-end gap-1.5">
                    {sportLabels.length > 0
                      ? sportLabels.map((sport) => (
                          <Badge key={sport} variant="accent">
                            {sport}
                          </Badge>
                        ))
                      : '—'}
                  </span>
                }
              />
            </dl>
          </CardContent>
        </Card>

        <Card className="min-w-0 md:col-span-2 xl:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
              {td('rolesCardTitle')}
            </CardTitle>
            <CardDescription>{td('rolesCardDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {roleLabels.map((label) => (
                <Badge key={label} variant="secondary">
                  {label}
                </Badge>
              ))}
            </div>
            <div className="rounded-lg border border-border bg-muted/50 px-3.5 py-3 text-sm">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {td('userLabel')}
              </p>
              <p className="mt-1 font-medium break-words">{ctx.user.name}</p>
              <p className="truncate text-xs text-muted-foreground">{ctx.user.email}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
