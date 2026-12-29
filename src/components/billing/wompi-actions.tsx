'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { RefreshCcw, Wallet } from 'lucide-react';
import { resolveWompiMismatchAction, retryWompiTransactionAction } from '@/modules/finance/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SubmitButton } from '@/components/ui/submit-button';

/** Staff reconciliation actions for one Wompi transaction (retry or resolve mismatch). */
export function WompiTransactionActionForm({
  transactionId,
  mode,
}: {
  transactionId: string;
  mode: 'retry' | 'resolve';
}) {
  const t = useTranslations('WompiStaff');
  const [state, formAction] = useActionState(
    mode === 'retry' ? retryWompiTransactionAction : resolveWompiMismatchAction,
    initialFormActionState,
  );
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="transactionId" value={transactionId} />
      <SubmitButton
        size="sm"
        variant={mode === 'retry' ? 'outline' : 'default'}
        pendingChildren={mode === 'retry' ? t('retrying') : t('resolving')}
      >
        {mode === 'retry' ? (
          <RefreshCcw className="size-4" aria-hidden="true" />
        ) : (
          <Wallet className="size-4" aria-hidden="true" />
        )}
        {mode === 'retry' ? t('retry') : t('resolve')}
      </SubmitButton>
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' && state.message ? (
        <Alert variant="success" role="status">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
