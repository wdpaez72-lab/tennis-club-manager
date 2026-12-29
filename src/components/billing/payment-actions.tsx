'use client';

import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { confirmPaymentAction } from '@/modules/finance/actions';
import { SubmitButton } from '@/components/ui/submit-button';

/** Inline form button that confirms a pending bank transfer (payments:reconcile). */
export function ConfirmPaymentButton({
  paymentId,
  label,
  pendingLabel,
}: {
  paymentId: string;
  label?: string;
  pendingLabel?: string;
}) {
  const t = useTranslations('Payments');
  return (
    <form action={confirmPaymentAction}>
      <input type="hidden" name="paymentId" value={paymentId} />
      <SubmitButton size="sm" pendingChildren={pendingLabel ?? t('confirming')}>
        <Check className="size-4" aria-hidden="true" />
        {label ?? t('confirm')}
      </SubmitButton>
    </form>
  );
}
