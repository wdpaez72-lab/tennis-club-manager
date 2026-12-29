import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { minorUnitsToInput } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listCoaches } from '@/modules/scheduling/access';
import { getProgram } from '@/modules/scheduling/programs';
import { listFacilities } from '@/modules/scheduling/facilities';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { ProgramForm } from '@/components/scheduling/program-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('ProgramForm');
  return { title: t('submitUpdate') };
}

export default async function EditProgramPage({ params }: { params: Promise<{ id: string }> }) {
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
  const [tp, { id }] = await Promise.all([getTranslations('ProgramForm'), params]);
  let program;
  try {
    program = await getProgram(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={tp('backToPrograms')}
          description={tp('noFacilities')}
          backHref="/programs"
          backLabel={tp('backToPrograms')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [facilities, coaches] = await Promise.all([
    listFacilities(ctx, { status: 'all' }),
    listCoaches(ctx.organizationId),
  ]);
  const currency = ctx.settings.currency || 'COP';
  const facilityOptions = facilities.map((f) => ({ id: f.id, label: f.name }));
  if (program.facilityId && !facilityOptions.some((f) => f.id === program.facilityId)) {
    facilityOptions.push({
      id: program.facilityId,
      label: program.facilityName ?? program.facilityId,
    });
  }
  const coachOptions = coaches.map((c) => ({ id: c.id, label: c.name }));
  if (program.coachUserId && !coachOptions.some((c) => c.id === program.coachUserId)) {
    coachOptions.push({ id: program.coachUserId, label: program.coachName ?? program.coachUserId });
  }
  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href={`/programs/${program.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {tp('backToPrograms')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
          {program.name}
        </h1>
      </div>
      <ProgramForm
        mode="edit"
        programId={program.id}
        facilities={facilityOptions}
        coaches={coachOptions}
        clubDefaults={{
          horizonDays: ctx.settings.bookingHorizonDays,
          cancellationHours: ctx.settings.cancellationWindowHours,
          offerHours: ctx.settings.waitlistOfferExpiryHours,
        }}
        defaultValues={{
          kind: program.kind,
          name: program.name,
          description: program.description ?? '',
          facilityId: program.facilityId ?? '',
          coachUserId: program.coachUserId ?? '',
          capacity: program.capacity === null ? '' : String(program.capacity),
          price: minorUnitsToInput(program.priceCents, currency),
          billingCadence: program.billingCadence,
          startDate: program.startDate,
          endDate: program.endDate ?? '',
          recurrenceWeekday:
            program.recurrenceWeekday === null ? '' : String(program.recurrenceWeekday),
          startTime: program.startTime ?? '',
          endTime: program.endTime ?? '',
          bookingHorizonDays:
            program.bookingHorizonDays === null ? '' : String(program.bookingHorizonDays),
          cancellationWindowHours:
            program.cancellationWindowHours === null ? '' : String(program.cancellationWindowHours),
          waitlistEnabled: program.waitlistEnabled,
          waitlistOfferExpiryHours:
            program.waitlistOfferExpiryHours === null
              ? ''
              : String(program.waitlistOfferExpiryHours),
          active: program.active,
        }}
      />
    </div>
  );
}
