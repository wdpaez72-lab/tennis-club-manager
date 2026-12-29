import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { minorUnitsToInput } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getPlan } from '@/modules/memberships/plans';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { PlanForm } from '@/components/billing/plan-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Plans');
  return { title: t('editTitle') };
}

export default async function EditPlanPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [t, tPlanForm] = await Promise.all([getTranslations('Plans'), getTranslations('PlanForm')]);
  if (!ctx.permissions.includes('plans:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const { id } = await params;
  let plan;
  try {
    plan = await getPlan(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          backHref="/plans"
          backLabel={t('backToPlans')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const currency = ctx.settings.currency || 'COP';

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
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
          {t('editTitle')}: {plan.name}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {tPlanForm('priceHelp')}
        </p>
      </div>
      <PlanForm
        mode="edit"
        planId={plan.id}
        defaultValues={{
          name: plan.name,
          description: plan.description ?? '',
          price: minorUnitsToInput(plan.priceCents, currency),
          billingPeriod: plan.billingPeriod,
          joiningFee: minorUnitsToInput(plan.joiningFeeCents, currency),
          gracePeriodDays: plan.gracePeriodDays === null ? '' : String(plan.gracePeriodDays),
          active: plan.active,
        }}
      />
    </div>
  );
}
