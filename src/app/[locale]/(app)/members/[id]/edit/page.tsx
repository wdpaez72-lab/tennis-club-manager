import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { canViewMedicalNotes, getMember, hasClubWideMemberScope } from '@/modules/members/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { MemberForm } from '@/components/members/member-form';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('EditMember');
  return { title: t('metaTitle') };
}

export default async function EditMemberPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!hasClubWideMemberScope(ctx) || !ctx.permissions.includes('members:manage')) {
    return <ForbiddenCard />;
  }

  const { id } = await params;
  const [t, detailT] = await Promise.all([
    getTranslations('EditMember'),
    getTranslations('MemberDetail'),
  ]);

  let member;
  try {
    member = await getMember(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={detailT('notFoundTitle')}
          description={detailT('notFoundDescription')}
          backHref="/members"
          backLabel={detailT('backToMembers')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <Link
          href={`/members/${member.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {detailT('backToMembers')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle', { name: member.fullName })}
        </p>
      </header>
      <Card>
        <CardContent>
          <MemberForm
            mode="edit"
            memberId={member.id}
            canViewMedical={canViewMedicalNotes(ctx)}
            cancelHref={`/members/${member.id}`}
            defaultValues={{
              firstName: member.firstName,
              lastName: member.lastName,
              birthDate: member.birthDate,
              documentType: member.documentType ?? '',
              documentNumber: member.documentNumber ?? '',
              email: member.email ?? '',
              phone: member.phone ?? '',
              address: member.address ?? '',
              emergencyContactName: member.emergencyContactName ?? '',
              emergencyContactPhone: member.emergencyContactPhone ?? '',
              medicalNotes: member.medicalNotes ?? '',
              notes: member.notes ?? '',
              status: member.status,
              joinedAt: member.joinedAt,
            }}
          />
        </CardContent>
      </Card>
      <div>
        <Link
          href={`/members/${member.id}`}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {detailT('backToMembers')}
        </Link>
      </div>
    </div>
  );
}
