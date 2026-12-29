import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getNotificationPreferencesForUser } from '@/modules/notifications/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotificationPreferencesForm } from '@/components/notifications/preferences-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Notifications');
  return { title: t('preferences.metaTitle') };
}

export default async function NotificationPreferencesPage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  // Preference controls are limited to roles with `notifications:manage_own`
  // (admin + members) per DESIGN.md §3.
  if (!ctx.permissions.includes('notifications:manage_own')) return <ForbiddenCard />;

  const t = await getTranslations('Notifications');
  const { preferences } = await getNotificationPreferencesForUser(ctx.organizationId, ctx.user.id);

  return (
    <div className="mx-auto min-w-0 max-w-4xl space-y-6">
      <header className="space-y-2">
        <Link
          href="/notifications"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('preferences.backToInbox')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {t('preferences.title')}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('preferences.subtitle')}
        </p>
      </header>
      <NotificationPreferencesForm preferences={preferences} />
    </div>
  );
}
