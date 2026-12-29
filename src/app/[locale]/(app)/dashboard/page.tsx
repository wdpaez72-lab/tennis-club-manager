import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  ArrowRight,
  Bell,
  Building2,
  CalendarDays,
  CircleCheck,
  Clock,
  Coins,
  ExternalLink,
  Globe,
  IdCard,
  Languages,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatLongDateInTimeZone, getHourInTimeZone } from '@/lib/dates';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listAccessibleMembers } from '@/modules/members/service';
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

export default async function DashboardPage() {
  const ctx = await requirePageOrgContext();
  const [t, rolesT] = await Promise.all([getTranslations('Dashboard'), getTranslations('Roles')]);

  const { settings, user } = ctx;
  const now = new Date();
  const hour = getHourInTimeZone(now, settings.timezone);
  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const greeting =
    hour < 12
      ? t('greetingMorning', { name: firstName })
      : hour < 19
        ? t('greetingAfternoon', { name: firstName })
        : t('greetingEvening', { name: firstName });
  const dateLabel = formatLongDateInTimeZone(now, settings.timezone, settings.locale);
  const roleLabels = ctx.roles.map((role) => rolesT(role));
  const sportLabels = settings.enabledSports.map((key) =>
    key === 'tennis' ? t('sportTennis') : key,
  );
  const foundationItems = [
    t('foundationMultitenant'),
    t('foundationSecurity'),
    t('foundationApi'),
    t('foundationJobs'),
    t('foundationPwa'),
  ];
  const upcomingModules: Array<{ icon: LucideIcon; label: string }> = [
    { icon: Users, label: t('moduleMembers') },
    { icon: CalendarDays, label: t('moduleScheduling') },
    { icon: Wallet, label: t('moduleFinance') },
    { icon: Bell, label: t('moduleNotifications') },
  ];
  const canViewSettings = ctx.permissions.includes('settings:view');
  // Members (and guardians with the `member` role) get a shortcut to their portal.
  const portal = ctx.roles.includes('member') ? await listAccessibleMembers(ctx) : null;

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
          <Clock className="size-4" aria-hidden="true" />
          <span>{t('todayIs', { date: dateLabel })}</span>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          {greeting}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 lg:gap-6">
        {portal ? (
          <Card className="border-primary/25 bg-primary/[0.03] md:col-span-2 xl:col-span-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <IdCard className="size-4" aria-hidden="true" />
                </span>
                {t('portalCardTitle')}
              </CardTitle>
              <CardDescription>{t('portalCardDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1.5 text-sm">
                <p className="font-medium">
                  {portal.self ? t('portalAccountLinked') : t('portalAccountMissing')}
                </p>
                <p className="text-muted-foreground">
                  {t('portalFamilyCount', { count: portal.juniors.length })}
                </p>
              </div>
              <Link href="/profile" className={buttonVariants({ className: 'sm:shrink-0' })}>
                {t('portalProfileLink')}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                <Building2 className="size-4" aria-hidden="true" />
              </span>
              {t('orgCardTitle')}
            </CardTitle>
            <CardDescription>{ctx.organization.name}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="space-y-4">
              <InfoRow icon={Languages} label={t('localeLabel')} value={settings.locale} />
              <InfoRow icon={Coins} label={t('currencyLabel')} value={settings.currency} />
              <InfoRow icon={Globe} label={t('timezoneLabel')} value={settings.timezone} />
              <InfoRow
                icon={Users}
                label={t('sportsLabel')}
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

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
              {t('rolesCardTitle')}
            </CardTitle>
            <CardDescription>{t('rolesCardDescription')}</CardDescription>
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
                {t('userLabel')}
              </p>
              <p className="mt-1 font-medium">{ctx.user.name}</p>
              <p className="truncate text-xs text-muted-foreground">{ctx.user.email}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="md:col-span-2 xl:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                <CircleCheck className="size-4" aria-hidden="true" />
              </span>
              {t('foundationTitle')}
            </CardTitle>
            <CardDescription>{t('foundationDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {foundationItems.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm leading-snug">
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Sparkles className="size-4" aria-hidden="true" />
            </span>
            {t('nextPhasesTitle')}
          </CardTitle>
          <CardDescription>{t('nextPhasesDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {upcomingModules.map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3.5"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-card text-primary shadow-xs">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="text-sm font-medium">{label}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {canViewSettings ? (
              <Link href="/settings" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                {t('settingsLink')}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            ) : null}
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              {t('apiLink')}
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
