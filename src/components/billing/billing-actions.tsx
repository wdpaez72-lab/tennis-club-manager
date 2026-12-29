'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Play, RefreshCcw } from 'lucide-react';
import { runBillingAction, syncSubscriptionStatusesAction } from '@/modules/finance/actions';
import { initialFormActionState, type FormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SubmitButton } from '@/components/ui/submit-button';

function ResultAlert({ state }: { state: FormActionState }) {
  if (state.status === 'idle' || !state.message) return null;
  if (state.status === 'success') {
    return (
      <Alert variant="success" role="status">
        <CircleCheck className="size-4" aria-hidden="true" />
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertDescription>{state.message}</AlertDescription>
    </Alert>
  );
}

/** Manual "Run billing now" form (invoices:manage). */
export function RunBillingForm({ asOfDate }: { asOfDate: string }) {
  const t = useTranslations('BillingPage');
  const [state, formAction] = useActionState(runBillingAction, initialFormActionState);
  return (
    <div className="space-y-3">
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="asOfDate" value={asOfDate} />
        <SubmitButton pendingChildren={t('running')}>
          <Play className="size-4" aria-hidden="true" />
          {t('runNow')}
        </SubmitButton>
        <p className="text-xs leading-relaxed text-muted-foreground">{t('runHelp')}</p>
      </form>
      <ResultAlert state={state} />
    </div>
  );
}

/** Update subscription statuses from overdue invoices (invoices:manage). */
export function SyncStatusesForm({ asOfDate }: { asOfDate: string }) {
  const t = useTranslations('BillingPage');
  const [state, formAction] = useActionState(
    syncSubscriptionStatusesAction,
    initialFormActionState,
  );
  return (
    <div className="space-y-3">
      <form action={formAction}>
        <input type="hidden" name="asOfDate" value={asOfDate} />
        <SubmitButton variant="outline" pendingChildren={t('syncing')}>
          <RefreshCcw className="size-4" aria-hidden="true" />
          {t('syncStatus')}
        </SubmitButton>
      </form>
      <ResultAlert state={state} />
    </div>
  );
}
