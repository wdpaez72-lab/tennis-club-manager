import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { ExpenseForm } from '@/components/expenses/expense-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Expenses');
  return { title: t('metaTitle') };
}

export default async function NewExpensePage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (
    !hasClubWideMemberScope(ctx) ||
    !ctx.permissions.includes('expenses:view') ||
    !ctx.permissions.includes('expenses:manage')
  ) {
    return <ForbiddenCard />;
  }

  const t = await getTranslations('Expenses');
  const today = getDateKeyInTimeZone(new Date(), ctx.settings.timezone);

  return (
    <div className="mx-auto min-w-0 max-w-3xl space-y-6">
      <header className="space-y-2">
        <Link
          href="/expenses"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToExpenses')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('newTitle')}</h1>
      </header>
      <ExpenseForm
        mode="create"
        currency={ctx.settings.currency || 'COP'}
        defaultValues={{
          category: 'other',
          vendor: '',
          description: '',
          amount: '',
          expenseDate: today,
          paymentMethod: 'cash',
          reference: '',
          notes: '',
        }}
      />
    </div>
  );
}
