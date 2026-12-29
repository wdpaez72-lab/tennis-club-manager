import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Pencil, Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listFacilities } from '@/modules/scheduling/facilities';
import { setFacilityActiveAction } from '@/modules/scheduling/actions';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Facilities');
  return { title: t('metaTitle') };
}

export default async function FacilitiesPage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('bookings:view') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, ts] = await Promise.all([getTranslations('Facilities'), getTranslations('Scheduling')]);
  const facilities = await listFacilities(ctx, { status: 'all' });
  const canManage = ctx.permissions.includes('bookings:manage');
  const { locale, currency: rawCurrency } = ctx.settings;
  const currency = rawCurrency || 'COP';

  return (
    <div className="min-w-0 space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t('subtitle')}
          </p>
        </div>
        {canManage ? (
          <Link href="/facilities/new" className={buttonVariants({ className: 'w-fit shrink-0' })}>
            <Plus className="size-4" aria-hidden="true" />
            {t('newFacility')}
          </Link>
        ) : null}
      </header>

      {facilities.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="text-base font-semibold">{t('emptyTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('emptyDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {facilities.map((facility) => (
            <li key={facility.id}>
              <Card className="min-w-0">
                <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                  <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <p className="text-base font-semibold break-words">{facility.name}</p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={facility.active ? 'success' : 'outline'}>
                          {facility.active ? t('statusActive') : t('statusArchived')}
                        </Badge>
                        <Badge variant="secondary">
                          {ts(`facilityType.${facility.facilityType}`)}
                        </Badge>
                        <Badge variant="outline">
                          {facility.indoor ? t('indoorLabel') : t('outdoorLabel')}
                        </Badge>
                      </div>
                      {facility.surface ? (
                        <p className="text-sm text-muted-foreground">
                          {t('surfaceLabel', { surface: facility.surface })}
                        </p>
                      ) : null}
                      {facility.notes ? (
                        <p className="text-sm leading-relaxed break-words text-muted-foreground">
                          {facility.notes}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0 sm:text-right">
                      <p className="text-base font-semibold tabular-nums">
                        {formatMoney(facility.hourlyFeeCents, { locale, currency })}
                      </p>
                      <p className="text-xs text-muted-foreground">{t('perHour')}</p>
                    </div>
                  </div>
                  {canManage ? (
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/facilities/${facility.id}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                        {t('editAction')}
                      </Link>
                      <form action={setFacilityActiveAction}>
                        <input type="hidden" name="facilityId" value={facility.id} />
                        <input
                          type="hidden"
                          name="active"
                          value={facility.active ? 'false' : 'true'}
                        />
                        <SubmitButton
                          variant={facility.active ? 'ghost' : 'default'}
                          size="sm"
                          pendingChildren={facility.active ? t('archiving') : t('reactivating')}
                        >
                          {facility.active ? t('archive') : t('reactivate')}
                        </SubmitButton>
                      </form>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
