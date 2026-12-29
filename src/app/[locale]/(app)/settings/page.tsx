import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  Activity,
  Bell,
  Building2,
  CircleDollarSign,
  Clock,
  Globe,
  Languages,
  Mail,
  Phone,
  Settings2,
  ShieldCheck,
  Timer,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { getInitials } from '@/lib/format';
import { requirePermission, type OrgContext } from '@/modules/organizations/context';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { SettingsForm } from '@/components/settings/settings-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Settings');
  return { title: t('metaTitle') };
}

async function ForbiddenCard() {
  const t = await getTranslations('Errors');
  return (
    <div className="mx-auto max-w-lg space-y-4 py-10 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
        <ShieldCheck className="size-6" aria-hidden="true" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{t('forbiddenTitle')}</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{t('forbiddenDescription')}</p>
      <div className="pt-2">
        <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
          {t('backToDashboard')}
        </Link>
      </div>
    </div>
  );
}

function DetailRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <dt className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </dt>
      <dd className="text-sm font-medium break-words sm:text-right">{children}</dd>
    </div>
  );
}

function RuleRow({
  icon: Icon,
  label,
  help,
  value,
}: {
  icon: LucideIcon;
  label: string;
  help: string;
  value: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-muted/30 px-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-primary shadow-xs">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{label}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{help}</p>
        </div>
      </div>
      <Badge variant="secondary" className="shrink-0 text-sm">
        {value}
      </Badge>
    </div>
  );
}

export default async function SettingsPage() {
  let ctx: OrgContext;
  try {
    ctx = await requirePageOrgContext();
    requirePermission(ctx, 'settings:view');
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return <ForbiddenCard />;
    }
    throw error;
  }

  const t = await getTranslations('Settings');
  const { settings } = ctx;
  const canManage = ctx.permissions.includes('settings:manage');
  const notAvailable = '—';
  const nowLabel = formatDateTimeInTimeZone(new Date(), settings.timezone, settings.locale);

  const channels = [
    { key: 'inApp', label: t('channelInApp'), enabled: settings.notificationChannels.inApp },
    { key: 'email', label: t('channelEmail'), enabled: settings.notificationChannels.email },
    {
      key: 'whatsapp',
      label: t('channelWhatsapp'),
      enabled: settings.notificationChannels.whatsapp,
    },
    { key: 'sms', label: t('channelSms'), enabled: settings.notificationChannels.sms },
    { key: 'push', label: t('channelPush'), enabled: settings.notificationChannels.push },
  ];

  const sportLabels = settings.enabledSports.map((sport) =>
    sport === 'tennis' ? t('sportTennis') : sport,
  );

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t('subtitle')}
          </p>
        </div>
        {canManage ? (
          <Link
            href="/settings/system"
            className={buttonVariants({ variant: 'outline', className: 'w-fit shrink-0' })}
          >
            <Activity className="size-4" aria-hidden="true" />
            {t('systemStatusLink')}
          </Link>
        ) : null}
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Building2 className="size-4" aria-hidden="true" />
                </span>
                {t('organizationTitle')}
              </CardTitle>
              <CardDescription>{t('organizationDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center gap-4">
                <div
                  className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-primary text-lg font-semibold text-primary-foreground"
                  aria-hidden="true"
                >
                  {getInitials(settings.name)}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold">{settings.name}</p>
                  <p className="text-sm text-muted-foreground">{t('logoPlaceholder')}</p>
                </div>
              </div>
              <Separator />
              <dl className="space-y-4">
                <DetailRow icon={Building2} label={t('nameLabel')}>
                  {settings.name}
                </DetailRow>
                <DetailRow icon={Globe} label={t('slugLabel')}>
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
                    {ctx.organization.slug}
                  </code>
                </DetailRow>
                <DetailRow icon={Mail} label={t('contactEmailLabel')}>
                  {settings.contactEmail ?? notAvailable}
                </DetailRow>
                <DetailRow icon={Phone} label={t('contactPhoneLabel')}>
                  {settings.contactPhone ?? notAvailable}
                </DetailRow>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Globe className="size-4" aria-hidden="true" />
                </span>
                {t('regionalTitle')}
              </CardTitle>
              <CardDescription>{t('regionalDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="space-y-4">
                <DetailRow icon={Languages} label={t('localeLabel')}>
                  {t('localeValue')}{' '}
                  <span className="text-muted-foreground">({settings.locale})</span>
                </DetailRow>
                <DetailRow icon={CircleDollarSign} label={t('currencyLabel')}>
                  {settings.currency === 'COP' ? t('currencyCop') : settings.currency}
                </DetailRow>
                <DetailRow icon={Clock} label={t('timezoneLabel')}>
                  {settings.timezone}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t('currentTimePreview', { datetime: nowLabel })}
                  </span>
                </DetailRow>
                <DetailRow icon={Users} label={t('sportsLabel')}>
                  <span className="inline-flex flex-wrap gap-1.5 sm:justify-end">
                    {sportLabels.length > 0
                      ? sportLabels.map((sport) => (
                          <Badge key={sport} variant="accent">
                            {sport}
                          </Badge>
                        ))
                      : notAvailable}
                  </span>
                </DetailRow>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Settings2 className="size-4" aria-hidden="true" />
                </span>
                {t('rulesTitle')}
              </CardTitle>
              <CardDescription>{t('rulesDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <RuleRow
                icon={Timer}
                label={t('bookingHorizonLabel')}
                help={t('bookingHorizonHelp')}
                value={t('daysValue', { count: settings.bookingHorizonDays })}
              />
              <RuleRow
                icon={Clock}
                label={t('cancellationWindowLabel')}
                help={t('cancellationWindowHelp')}
                value={t('hoursValue', { count: settings.cancellationWindowHours })}
              />
              <RuleRow
                icon={Bell}
                label={t('waitlistOfferExpiryLabel')}
                help={t('waitlistOfferExpiryHelp')}
                value={t('hoursValue', { count: settings.waitlistOfferExpiryHours })}
              />
              <RuleRow
                icon={Timer}
                label={t('gracePeriodLabel')}
                help={t('gracePeriodHelp')}
                value={t('daysValue', { count: settings.gracePeriodDays })}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Bell className="size-4" aria-hidden="true" />
                </span>
                {t('notificationsTitle')}
              </CardTitle>
              <CardDescription>{t('notificationsDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {channels.map((channel) => (
                  <li
                    key={channel.key}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5"
                  >
                    <span className="text-sm font-medium">{channel.label}</span>
                    <Badge variant={channel.enabled ? 'success' : 'outline'}>
                      {channel.enabled ? t('channelEnabled') : t('channelDisabled')}
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 xl:sticky xl:top-24 xl:self-start">
          {canManage ? (
            <Card>
              <CardHeader>
                <CardTitle>{t('editTitle')}</CardTitle>
                <CardDescription>{t('editDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                <SettingsForm
                  defaultValues={{
                    name: settings.name,
                    contactEmail: settings.contactEmail ?? '',
                    contactPhone: settings.contactPhone ?? '',
                    bookingHorizonDays: settings.bookingHorizonDays,
                    cancellationWindowHours: settings.cancellationWindowHours,
                    waitlistOfferExpiryHours: settings.waitlistOfferExpiryHours,
                    gracePeriodDays: settings.gracePeriodDays,
                    reminderLeadHours: settings.reminderLeadHours,
                  }}
                />
              </CardContent>
            </Card>
          ) : (
            <Alert>
              <ShieldCheck className="size-4" aria-hidden="true" />
              <AlertTitle>{t('editTitle')}</AlertTitle>
              <AlertDescription>{t('readOnlyNotice')}</AlertDescription>
            </Alert>
          )}
        </div>
      </div>
    </div>
  );
}
