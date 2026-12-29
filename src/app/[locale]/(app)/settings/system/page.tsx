import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  ListChecks,
  Mail,
  Send,
  Webhook,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getSystemStatus } from '@/modules/system/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('System');
  return { title: t('metaTitle') };
}

function Stat({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: number | string;
  tone?: 'default' | 'danger' | 'success';
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-3.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={
          tone === 'danger' && Number(value) > 0
            ? 'mt-1 text-xl font-semibold tabular-nums text-destructive'
            : tone === 'success'
              ? 'mt-1 text-xl font-semibold tabular-nums text-success'
              : 'mt-1 text-xl font-semibold tabular-nums'
        }
      >
        {value}
      </p>
    </div>
  );
}

export default async function SystemStatusPage() {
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

  const t = await getTranslations('System');
  const status = await getSystemStatus(ctx);
  const { locale, timezone } = ctx.settings;
  const dateTime = (value: Date) => formatDateTimeInTimeZone(value, timezone, locale);

  const providerRows = [
    { key: 'email', label: t('providers.email'), state: status.providers.email },
    { key: 'whatsapp', label: t('providers.whatsapp'), state: status.providers.whatsapp },
    { key: 'sms', label: t('providers.sms'), state: status.providers.sms },
  ] as const;

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToSettings')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('generatedAt', { date: dateTime(status.generatedAt) })}
        </p>
      </header>

      <section aria-labelledby="system-jobs" className="min-w-0 space-y-3">
        <div className="flex items-center gap-2">
          <ListChecks className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <h2 id="system-jobs" className="text-lg font-semibold tracking-tight">
            {t('jobsTitle')}
          </h2>
        </div>
        <p className="text-sm text-muted-foreground">{t('jobsSubtitle')}</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t('jobStatus.queued')} value={status.jobs.counts.queued} />
          <Stat label={t('jobStatus.running')} value={status.jobs.counts.running} />
          <Stat
            label={t('jobStatus.completed')}
            value={status.jobs.counts.completed}
            tone="success"
          />
          <Stat label={t('jobStatus.failed')} value={status.jobs.counts.failed} tone="danger" />
        </div>
        {status.jobs.oldestQueuedAt ? (
          <p className="text-xs text-muted-foreground">
            {t('oldestQueued', { date: dateTime(status.jobs.oldestQueuedAt) })}
          </p>
        ) : null}

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
              {t('failedJobsTitle')}
            </CardTitle>
            <CardDescription>{t('failedJobsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            {status.jobs.recentFailed.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
                {t('noFailedJobs')}
              </p>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label={t('failedJobsTitle')}
                className="w-full overflow-x-auto"
              >
                <table className="w-full min-w-[42rem] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs tracking-wide text-muted-foreground uppercase">
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('columns.type')}
                      </th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">
                        {t('columns.attempts')}
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        {t('columns.error')}
                      </th>
                      <th scope="col" className="py-2 font-medium">
                        {t('columns.updatedAt')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.jobs.recentFailed.map((job) => (
                      <tr
                        key={job.id}
                        className="border-b border-border/60 align-top last:border-0"
                      >
                        <td className="py-2.5 pr-3 font-mono text-xs break-all">{job.type}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {job.attempts}/{job.maxAttempts}
                        </td>
                        <td className="max-w-[20rem] py-2.5 pr-3 text-xs break-words text-muted-foreground">
                          {job.lastError ?? '—'}
                        </td>
                        <td className="py-2.5 text-xs whitespace-nowrap text-muted-foreground">
                          {dateTime(job.updatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Send className="size-4 shrink-0 text-primary" aria-hidden="true" />
              {t('deliveriesTitle')}
            </CardTitle>
            <CardDescription>{t('deliveriesDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat
                label={t('deliveryStatus.sent')}
                value={status.deliveries.counts.sent}
                tone="success"
              />
              <Stat label={t('deliveryStatus.skipped')} value={status.deliveries.counts.skipped} />
              <Stat label={t('deliveryStatus.queued')} value={status.deliveries.counts.queued} />
              <Stat
                label={t('deliveryStatus.failed')}
                value={status.deliveries.counts.failed}
                tone="danger"
              />
              <Stat
                label={t('deliveryStatus.dead')}
                value={status.deliveries.counts.dead}
                tone="danger"
              />
            </div>
            <Link
              href="/announcements/deliveries"
              className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit' })}
            >
              {t('openDeliveryLog')}
            </Link>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Webhook className="size-4 shrink-0 text-primary" aria-hidden="true" />
              {t('webhooksTitle')}
            </CardTitle>
            <CardDescription>{t('webhooksDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Stat label={t('webhooksLast24h')} value={status.webhooks.last24h} />
              <Stat
                label={t('webhooksInvalidLast24h')}
                value={status.webhooks.invalidLast24h}
                tone="danger"
              />
            </div>
            <Link
              href="/payments/wompi"
              className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit' })}
            >
              {t('openWompi')}
            </Link>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Mail className="size-4 shrink-0 text-primary" aria-hidden="true" />
              {t('providersTitle')}
            </CardTitle>
            <CardDescription>{t('providersDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {providerRows.map(({ key, label, state }) => (
              <div
                key={key}
                data-testid={`system-provider-${key}`}
                className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-muted/20 p-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{label}</p>
                  {!state.configured && state.reason ? (
                    <p className="text-xs break-words text-muted-foreground">{state.reason}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{state.provider}</p>
                  )}
                </div>
                <Badge variant={state.configured ? 'success' : 'secondary'}>
                  {state.configured ? t('ready') : t('notReady')}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="size-4 shrink-0 text-primary" aria-hidden="true" />
              {t('infrastructureTitle')}
            </CardTitle>
            <CardDescription>{t('infrastructureDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-3.5">
              <span className="text-muted-foreground">{t('storageLabel')}</span>
              <Badge variant="outline">{status.infrastructure.storageDriver}</Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-3.5">
              <span className="text-muted-foreground">{t('paymentGatewayLabel')}</span>
              <Badge
                variant={status.infrastructure.paymentGatewayConfigured ? 'success' : 'secondary'}
              >
                {status.infrastructure.paymentGatewayConfigured ? t('ready') : t('notReady')}
              </Badge>
            </div>
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <Activity className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {t('healthHint')}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
