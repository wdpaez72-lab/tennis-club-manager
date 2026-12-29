import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { minorUnitsToInput } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getFacility } from '@/modules/scheduling/facilities';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { FacilityForm } from '@/components/scheduling/facility-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Facilities');
  return { title: t('editTitle') };
}

export default async function EditFacilityPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('bookings:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, { id }] = await Promise.all([getTranslations('Facilities'), params]);
  let facility;
  try {
    facility = await getFacility(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          backHref="/facilities"
          backLabel={t('backToFacilities')}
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
          href="/facilities"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToFacilities')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
          {t('editTitle')}: {facility.name}
        </h1>
      </div>
      <FacilityForm
        mode="edit"
        facilityId={facility.id}
        defaultValues={{
          name: facility.name,
          facilityType: facility.facilityType,
          surface: facility.surface ?? '',
          indoor: facility.indoor,
          hourlyFee: minorUnitsToInput(facility.hourlyFeeCents, currency),
          active: facility.active,
          notes: facility.notes ?? '',
        }}
      />
    </div>
  );
}
