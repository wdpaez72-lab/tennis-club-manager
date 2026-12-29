import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, Mail, MessageCircle, Smartphone } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getChannelsReadiness, type ProviderStatus } from '@/modules/notifications/channels';
import { listNotificationDeliveries } from '@/modules/notifications/service';
import {
  DELIVERY_STATUSES,
  NOTIFICATION_CHANNELS,
  type DeliveryStatus,
  type ExternalChannel,
  type NotificationChannel,
} from '@/modules/notifications/types';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Deliveries');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

const STATUS_VARIANTS: Record<
  DeliveryStatus,
  'success' | 'secondary' | 'accent' | 'destructive' | 'outline'
> = {
  queued: 'accent',
  sent: 'success',
  skipped: 'secondary',
  failed: 'destructive',
  dead: 'outline',
};

export default async function NotificationDeliveriesPage({
  searchParams,
}: {
  searchParams: Promise<{
    channel?: string | string[];
    status?: string | string[];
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
  if (!hasClubWideMemberScope(ctx) || !ctx.permissions.includes('settings:manage')) {
    return <ForbiddenCard />;
  }

  const t = await getTranslations('Deliveries');
  const sp = await searchParams;
  const channelParam = first(sp.channel);
  const channel = (NOTIFICATION_CHANNELS as readonly string[]).includes(channelParam)
    ? (channelParam as NotificationChannel)
    : undefined;
  const statusParam = first(sp.status);
  const status = (DELIVERY_STATUSES as readonly string[]).includes(statusParam)
    ? (statusParam as DeliveryStatus)
    : undefined;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const result = await listNotificationDeliveries(ctx, { channel, status }, { page, pageSize: 20 });
  const providers = getChannelsReadiness();
  const { locale, timezone } = ctx.settings;
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const hasFilters = Boolean(channel || status);
  const count = (value: DeliveryStatus) => result.counts[value] ?? 0;

  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (channel) params.set('channel', channel);
    if (status) params.set('status', status);
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/announcements/deliveries?${query}` : '/announcements/deliveries';
  };

  const providerRows: Array<{
    key: ExternalChannel;
    icon: typeof Mail;
    status: ProviderStatus;
  }> = [
    { key: 'email', icon: Mail, status: providers.email },
    { key: 'whatsapp', icon: MessageCircle, status: providers.whatsapp },
    { key: 'sms', icon: Smartphone, status: providers.sms },
  ];

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <Link
          href="/announcements"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToAnnouncements')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-base">{t('providersTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {providerRows.map(({ key, icon: Icon, status: provider }) => (
            <div
              key={key}
              className="min-w-0 space-y-1.5 rounded-lg border border-border bg-muted/20 p-3.5"
              data-testid={`provider-${key}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  {t(`providers.${key}`)}
                </p>
                <Badge variant={provider.configured ? 'success' : 'secondary'}>
                  {provider.configured ? t('providerReady') : t('providerMissing')}
                </Badge>
              </div>
              {!provider.configured && provider.reason ? (
                <p className="text-xs leading-relaxed break-words text-muted-foreground">
                  {provider.reason}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">{provider.provider}</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardContent>
          <form
            method="get"
            className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,12rem)_minmax(0,12rem)_auto]"
          >
            <div className="min-w-0 space-y-2">
              <Label htmlFor="deliveries-channel">{t('filterChannel')}</Label>
              <Select id="deliveries-channel" name="channel" defaultValue={channel ?? ''}>
                <option value="">{t('allChannels')}</option>
                {NOTIFICATION_CHANNELS.map((value) => (
                  <option key={value} value={value}>
                    {t(`channelLabels.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="deliveries-status">{t('filterStatus')}</Label>
              <Select id="deliveries-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                {DELIVERY_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`statusLabels.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingChildren={t('filterSubmit')}>{t('filterSubmit')}</SubmitButton>
              {hasFilters ? (
                <Link
                  href="/announcements/deliveries"
                  className={buttonVariants({ variant: 'ghost' })}
                >
                  {t('clearFilters')}
                </Link>
              ) : null}
            </div>
          </form>
          <p className="mt-4 text-sm text-muted-foreground">
            {t('counts', {
              sent: count('sent'),
              skipped: count('skipped'),
              queued: count('queued'),
              failed: count('failed'),
              dead: count('dead'),
            })}
          </p>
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
          <Card className="min-w-0">
            <CardContent className="min-w-0 p-0">
              <div
                tabIndex={0}
                role="region"
                aria-label={t('title')}
                className="w-full overflow-x-auto"
              >
                <table data-testid="deliveries-table" className="w-full min-w-[54rem] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('createdAt')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('channel')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('recipient')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('template')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('status')}
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        {t('attempts')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t('error')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((delivery) => (
                      <tr
                        key={delivery.id}
                        className="border-b border-border/60 align-top last:border-0"
                      >
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                          {formatDateTimeInTimeZone(delivery.createdAt, timezone, locale)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {t(`channelLabels.${delivery.channel}`)}
                        </td>
                        <td className="max-w-[16rem] px-4 py-3">
                          <p className="break-all">{delivery.recipient}</p>
                          {delivery.recipientName ? (
                            <p className="text-xs break-words text-muted-foreground">
                              {delivery.recipientName}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 break-words">
                          {t(`templateLabels.${delivery.templateKey}`)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={STATUS_VARIANTS[delivery.status]}>
                            {t(`statusLabels.${delivery.status}`)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {delivery.attempts}/{delivery.maxAttempts}
                        </td>
                        <td className="max-w-[18rem] px-4 py-3 text-xs break-words text-muted-foreground">
                          {delivery.lastError ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
          {totalPages > 1 ? (
            <nav
              className="flex items-center justify-between gap-2"
              aria-label={t('pageInfo', { page: result.page, pages: totalPages })}
            >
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
