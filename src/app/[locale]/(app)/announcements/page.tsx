import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { and, asc, eq } from 'drizzle-orm';
import { Megaphone, ScrollText } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getDb } from '@/lib/db';
import { members as membersTable, programs as programsTable } from '@/db/schema';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listAnnouncements } from '@/modules/notifications/announcements';
import { ROLE_KEYS, type RoleKey } from '@/modules/auth/permissions';
import { AnnouncementComposer } from '@/components/announcements/announcement-composer';
import { SendDraftButton } from '@/components/announcements/send-draft-button';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Announcements');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function AnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!hasClubWideMemberScope(ctx) || !ctx.permissions.includes('announcements:send')) {
    return <ForbiddenCard />;
  }

  const t = await getTranslations('Announcements');
  const sp = await searchParams;
  const pageParam = Number.parseInt(first(sp.page), 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const db = getDb();
  const [programRows, memberRows, history] = await Promise.all([
    db
      .select({ id: programsTable.id, name: programsTable.name })
      .from(programsTable)
      .where(eq(programsTable.organizationId, ctx.organizationId))
      .orderBy(asc(programsTable.name))
      .limit(200),
    db
      .select({
        id: membersTable.id,
        firstName: membersTable.firstName,
        lastName: membersTable.lastName,
      })
      .from(membersTable)
      .where(
        and(eq(membersTable.organizationId, ctx.organizationId), eq(membersTable.status, 'active')),
      )
      .orderBy(asc(membersTable.lastName), asc(membersTable.firstName))
      .limit(200),
    listAnnouncements(ctx, { page, pageSize: 10 }),
  ]);

  const { locale, timezone } = ctx.settings;
  const canViewDeliveries = ctx.permissions.includes('settings:manage');
  const totalPages = Math.max(1, Math.ceil(history.total / history.pageSize));
  const pageHref = (nextPage: number) =>
    nextPage > 1 ? `/announcements?page=${nextPage}` : '/announcements';
  const roleLabel = (role: string) =>
    ROLE_KEYS.includes(role as RoleKey) ? t(`roleLabels.${role}`) : role;
  const audienceSummary = (audience: {
    all?: boolean;
    roles?: string[];
    programIds?: string[];
    memberIds?: string[];
  }): string => {
    const parts: string[] = [];
    if (audience.all) parts.push(t('audienceSummaryAll'));
    if (audience.roles && audience.roles.length > 0) {
      parts.push(t('audienceSummaryRoles', { roles: audience.roles.map(roleLabel).join(', ') }));
    }
    if (audience.programIds && audience.programIds.length > 0) {
      parts.push(t('audienceSummaryPrograms', { count: audience.programIds.length }));
    }
    if (audience.memberIds && audience.memberIds.length > 0) {
      parts.push(t('audienceSummaryMembers', { count: audience.memberIds.length }));
    }
    return parts.join(' · ') || t('audienceSummaryAll');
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
        {canViewDeliveries ? (
          <Link
            href="/announcements/deliveries"
            className={buttonVariants({ variant: 'outline', className: 'w-fit shrink-0' })}
          >
            <ScrollText className="size-4" aria-hidden="true" />
            {t('deliveriesLink')}
          </Link>
        ) : null}
      </header>

      <AnnouncementComposer
        programs={programRows}
        members={memberRows.map((member) => ({
          id: member.id,
          name: `${member.firstName} ${member.lastName}`.trim(),
        }))}
      />

      <section aria-labelledby="announcements-history" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="announcements-history" className="text-lg font-semibold tracking-tight">
            {t('historyTitle')}
          </h2>
          {history.total > 0 ? (
            <span className="text-sm text-muted-foreground">
              {t('resultsCount', { total: history.total })}
            </span>
          ) : null}
        </div>

        {history.items.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
              <Megaphone className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-semibold">{t('historyEmpty')}</p>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                {t('historyEmptyDescription')}
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <ul className="space-y-3">
              {history.items.map((announcement) => (
                <li key={announcement.id} data-testid="announcement-item">
                  <Card className="min-w-0">
                    <CardHeader className="space-y-2">
                      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                        <CardTitle className="min-w-0 text-base break-words">
                          {announcement.title}
                        </CardTitle>
                        <Badge
                          variant={announcement.status === 'sent' ? 'success' : 'secondary'}
                          data-testid="announcement-status"
                        >
                          {announcement.status === 'sent'
                            ? t('statusSent')
                            : announcement.status === 'sending'
                              ? t('statusSending')
                              : t('statusDraft')}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {audienceSummary(announcement.audience)} ·{' '}
                        {t('recipients', { count: announcement.recipientCount })}
                      </p>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-sm leading-relaxed break-words whitespace-pre-line text-muted-foreground">
                        {announcement.body}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {announcement.status === 'sent' && announcement.sentAt
                          ? t('sentAt', {
                              date: formatDateTimeInTimeZone(announcement.sentAt, timezone, locale),
                            })
                          : t('createdAt', {
                              date: formatDateTimeInTimeZone(
                                announcement.createdAt,
                                timezone,
                                locale,
                              ),
                            })}
                        {announcement.createdByName ? ` · ${announcement.createdByName}` : ''}
                      </p>
                      {announcement.status === 'draft' ? (
                        <SendDraftButton
                          announcementId={announcement.id}
                          recipientCount={announcement.recipientCount}
                        />
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
            {totalPages > 1 ? (
              <nav
                className="flex items-center justify-between gap-2"
                aria-label={t('pageInfo', { page: history.page, pages: totalPages })}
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
                  {t('pageInfo', { page: history.page, pages: totalPages })}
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
          </>
        )}
      </section>
    </div>
  );
}
