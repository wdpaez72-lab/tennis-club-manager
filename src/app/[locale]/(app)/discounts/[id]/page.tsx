import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { minorUnitsToInput } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getDiscount } from '@/modules/memberships/discounts';
import { listPlans } from '@/modules/memberships/plans';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { DiscountForm } from '@/components/billing/discount-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Discounts');
  return { title: t('editTitle') };
}

export default async function EditDiscountPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [t, tForm] = await Promise.all([
    getTranslations('Discounts'),
    getTranslations('DiscountForm'),
  ]);
  if (!ctx.permissions.includes('discounts:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const { id } = await params;
  let discount;
  try {
    discount = await getDiscount(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          backHref="/discounts"
          backLabel={t('backToDiscounts')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const plansPage = await listPlans(ctx, { status: 'all' }, { pageSize: 100 });
  const plans = plansPage.items.map((plan) => ({ id: plan.id, name: plan.name }));
  if (discount.planId && !plans.some((plan) => plan.id === discount.planId)) {
    plans.push({ id: discount.planId, name: discount.planName ?? discount.planId });
  }
  const currency = ctx.settings.currency || 'COP';
  const percentFmt = new Intl.NumberFormat(ctx.settings.locale, { maximumFractionDigits: 2 });

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href="/discounts"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToDiscounts')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
          {t('editTitle')}: {discount.name}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {tForm('helpPercent')}
        </p>
      </div>
      <DiscountForm
        mode="edit"
        discountId={discount.id}
        plans={plans}
        defaultValues={{
          name: discount.name,
          reason: discount.reason,
          type: discount.type,
          value:
            discount.type === 'percentage'
              ? percentFmt.format(discount.value / 100)
              : minorUnitsToInput(discount.value, currency),
          scope: discount.scope,
          planId: discount.planId ?? '',
          category: discount.category,
          active: discount.active,
        }}
      />
    </div>
  );
}
