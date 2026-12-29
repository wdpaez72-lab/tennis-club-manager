import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { PlanForm } from '@/components/billing/plan-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Plans');
  return { title: t('createTitle') };
}

export default async function NewPlanPage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('plans:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const t = await getTranslations('Plans');

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href="/plans"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToPlans')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('createTitle')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>
      <PlanForm mode="create" />
    </div>
  );
}
