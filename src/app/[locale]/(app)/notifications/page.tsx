import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Bell, Settings2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listNotifications } from '@/modules/notifications/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import {
  MarkAllNotificationsReadButton,
  MarkNotificationReadButton,
} from '@/components/notifications/notification-actions';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Notifications');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ unread?: string | string[]; page?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const t = await getTranslations('Notifications');
  const sp = await searchParams;
  const unreadOnly = first(sp.unread) === '1';
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const result = await listNotifications(ctx, { unreadOnly }, { page, pageSize: 20 });
  const { locale, timezone } = ctx.settings;
  const canManagePreferences = ctx.permissions.includes('notifications:manage_own');
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));

  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (unreadOnly) params.set('unread', '1');
    if (nextPage > 1) params.set('page', String(nextPage));
    const query = params.toString();
    return query ? `/notifications?${query}` : '/notifications';
  };

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t('subtitle')}
          </p>
          <p className="text-sm text-muted-foreground">
            {t('unreadCount', { count: result.unreadCount })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManagePreferences ? (
            <Link
              href="/notifications/preferences"
              className={buttonVariants({ variant: 'outline', className: 'w-fit shrink-0' })}
            >
              <Settings2 className="size-4" aria-hidden="true" />
              {t('preferencesLink')}
            </Link>
          ) : null}
          {result.unreadCount > 0 ? <MarkAllNotificationsReadButton /> : null}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t('title')}>
        <Link
          href="/notifications"
          className={buttonVariants({
            variant: unreadOnly ? 'outline' : 'default',
            size: 'sm',
          })}
          aria-current={!unreadOnly ? 'page' : undefined}
        >
          {t('filterAll')}
        </Link>
        <Link
          href="/notifications?unread=1"
          className={buttonVariants({
            variant: unreadOnly ? 'default' : 'outline',
            size: 'sm',
          })}
          aria-current={unreadOnly ? 'page' : undefined}
        >
          {t('filterUnread')}
        </Link>
      </div>

      {result.items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Bell className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-base font-semibold">
              {unreadOnly ? t('emptyUnreadTitle') : t('emptyTitle')}
            </p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {unreadOnly ? t('emptyUnreadDescription') : t('emptyDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t('resultsCount', { total: result.total })}
          </p>
          <ul className="space-y-3">
            {result.items.map((notification) => {
              const unread = notification.readAt === null;
              const rawLink =
                typeof notification.data.link === 'string' ? notification.data.link : null;
              const internalLink = rawLink && rawLink.startsWith('/') ? rawLink : null;
              const externalLink = rawLink && rawLink.startsWith('http') ? rawLink : null;
              return (
                <li key={notification.id} data-testid="notification-item">
                  <Card
                    className={unread ? 'min-w-0 border-primary/40 bg-primary/[0.03]' : 'min-w-0'}
                  >
                    <CardContent className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
                      <div className="flex min-w-0 items-start gap-3">
                        {unread ? (
                          <span
                            className="mt-1.5 size-2.5 shrink-0 rounded-full bg-primary"
                            aria-label={t('unreadLabel')}
                          />
                        ) : null}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={
                                unread
                                  ? 'min-w-0 text-base font-semibold break-words'
                                  : 'min-w-0 text-base font-medium break-words'
                              }
                            >
                              {notification.title}
                            </p>
                            <Badge variant="secondary">
                              {t(`categories.${notification.category}`)}
                            </Badge>
                            {unread ? <Badge variant="accent">{t('unreadLabel')}</Badge> : null}
                          </div>
                          <p className="text-sm leading-relaxed break-words whitespace-pre-line text-muted-foreground">
                            {notification.body}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTimeInTimeZone(notification.createdAt, timezone, locale)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {internalLink ? (
                          <Link
                            href={internalLink}
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            {t('viewDetail')}
                          </Link>
                        ) : null}
                        {externalLink ? (
                          <a
                            href={externalLink}
                            target="_blank"
                            rel="noreferrer"
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            {t('viewDetail')}
                          </a>
                        ) : null}
                        {unread ? (
                          <MarkNotificationReadButton notificationId={notification.id} />
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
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
