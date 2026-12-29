'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Trash2 } from 'lucide-react';
import { deleteExpenseAction } from '@/modules/expenses/actions';
import { Button } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';

/**
 * Two-step delete control: reveals an inline confirmation before submitting
 * the server action, so an expense (and its receipt) is never deleted by accident.
 */
export function DeleteExpenseButton({
  expenseId,
  variant = 'outline',
}: {
  expenseId: string;
  variant?: 'outline' | 'ghost';
}) {
  const t = useTranslations('Expenses');
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button type="button" variant={variant} size="sm" onClick={() => setConfirming(true)}>
        <Trash2 className="size-4" aria-hidden="true" />
        {t('delete')}
      </Button>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="min-w-0 text-sm text-foreground">
        <span className="font-medium">{t('deleteConfirm')}</span> {t('deleteHint')}
      </p>
      <div className="flex shrink-0 flex-wrap gap-2">
        <form action={deleteExpenseAction}>
          <input type="hidden" name="expenseId" value={expenseId} />
          <SubmitButton variant="destructive" size="sm" pendingChildren={t('deleting')}>
            {t('deleteConfirmAction')}
          </SubmitButton>
        </form>
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(false)}>
          {t('deleteCancel')}
        </Button>
      </div>
    </div>
  );
}
