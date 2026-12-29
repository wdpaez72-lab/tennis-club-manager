import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listCoaches } from '@/modules/scheduling/access';
import { listFacilities } from '@/modules/scheduling/facilities';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { ProgramForm } from '@/components/scheduling/program-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('ProgramForm');
  return { title: t('submitCreate') };
}

export default async function NewProgramPage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('classes:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, tp, facilities, coaches] = await Promise.all([
    getTranslations('Programs'),
    getTranslations('ProgramForm'),
    listFacilities(ctx, { status: 'active' }),
    listCoaches(ctx.organizationId),
  ]);
  const today = getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href="/programs"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {tp('backToPrograms')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('newProgram')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>
      <ProgramForm
        mode="create"
        facilities={facilities.map((f) => ({ id: f.id, label: f.name }))}
        coaches={coaches.map((c) => ({ id: c.id, label: c.name }))}
        clubDefaults={{
          horizonDays: ctx.settings.bookingHorizonDays,
          cancellationHours: ctx.settings.cancellationWindowHours,
          offerHours: ctx.settings.waitlistOfferExpiryHours,
        }}
        defaultValues={{ startDate: today }}
      />
    </div>
  );
}
