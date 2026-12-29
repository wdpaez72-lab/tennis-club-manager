import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { ArrowLeft, Paperclip } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { NotFoundError, ForbiddenError } from '@/lib/errors';
import { minorUnitsToInput } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getExpense } from '@/modules/expenses/service';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { DeleteExpenseButton } from '@/components/expenses/expense-actions';
import { ExpenseForm } from '@/components/expenses/expense-form';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Expenses');
  return { title: t('metaTitle') };
}

export default async function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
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

  const { id } = await params;
  const t = await getTranslations('Expenses');
  const currency = ctx.settings.currency || 'COP';
  let expense;
  try {
    expense = await getExpense(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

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
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('editTitle')}</h1>
        <p className="text-sm break-words text-muted-foreground">{expense.vendor}</p>
      </header>

      {expense.attachmentId ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 break-words">
              {t('form.currentReceipt', {
                name: expense.attachmentFileName ?? t('firstAttachment'),
              })}
            </span>
          </p>
          <a
            href={`/api/documents/expenses/${expense.id}/receipt`}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('viewReceipt')}
          </a>
        </div>
      ) : null}

      <ExpenseForm
        mode="edit"
        expenseId={expense.id}
        currency={expense.currency || currency}
        currentReceiptName={expense.attachmentFileName}
        defaultValues={{
          category: expense.category,
          vendor: expense.vendor,
          description: expense.description,
          amount: minorUnitsToInput(expense.amountCents, expense.currency || currency),
          expenseDate: expense.expenseDate,
          paymentMethod: expense.paymentMethod,
          reference: expense.reference ?? '',
          notes: expense.notes ?? '',
        }}
      />

      <Card className="min-w-0 border-destructive/30">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0 space-y-1">
            <p className="font-medium">{t('delete')}</p>
            <p className="text-sm text-muted-foreground">{t('deleteHint')}</p>
          </div>
          <DeleteExpenseButton expenseId={expense.id} />
        </CardContent>
      </Card>
    </div>
  );
}
