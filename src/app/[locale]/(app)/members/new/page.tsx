import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { canViewMedicalNotes, hasClubWideMemberScope } from '@/modules/members/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { MemberForm } from '@/components/members/member-form';
import { Card, CardContent } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('NewMember');
  return { title: t('metaTitle') };
}

export default async function NewMemberPage() {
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

  const t = await getTranslations('NewMember');

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <Link
          href="/members"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToMembers')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>
      <Card>
        <CardContent>
          <MemberForm
            mode="create"
            canViewMedical={canViewMedicalNotes(ctx)}
            cancelHref="/members"
          />
        </CardContent>
      </Card>
    </div>
  );
}
