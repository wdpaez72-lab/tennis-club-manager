'use client';

import { useActionState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { CreditCard, LoaderCircle } from 'lucide-react';
import { startOnlinePaymentAction } from '@/modules/finance/actions';
import { initialFormActionState } from '@/lib/action-state';
import { buttonVariants } from '@/components/ui/button';

/**
 * Starts a hosted Wompi checkout for the invoice. The server action returns
 * the signed checkout URL and the browser navigates to the gateway; card data
 * never touches our servers.
 */
export function PayOnlineButton({
  invoiceId,
  label,
  size = 'sm',
}: {
  invoiceId: string;
  label?: string;
  size?: 'sm' | 'default' | 'lg';
}) {
  const t = useTranslations('Wompi');
  const [state, formAction, pending] = useActionState(
    startOnlinePaymentAction,
    initialFormActionState,
  );

  useEffect(() => {
    if (state.status === 'success' && state.redirectUrl) {
      window.location.assign(state.redirectUrl);
    }
  }, [state]);

  const busy = pending || state.status === 'success';

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <button
        type="submit"
        disabled={busy}
        className={buttonVariants({ size, className: 'w-fit' })}
      >
        {busy ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <CreditCard className="size-4" aria-hidden="true" />
        )}
        {busy ? t('redirecting') : (label ?? t('payOnline'))}
      </button>
      {state.status === 'error' && state.message ? (
        <p className="text-xs text-destructive" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.status === 'success' && state.redirectUrl ? (
        <a
          href={state.redirectUrl}
          className="block text-xs text-primary underline underline-offset-4"
        >
          {t('continueToGateway')}
        </a>
      ) : null}
    </form>
  );
}
