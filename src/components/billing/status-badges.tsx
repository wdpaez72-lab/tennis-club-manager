'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import type { InvoiceStatus, PaymentStatus } from '@/modules/finance/validation';
import type { SubscriptionStatus } from '@/modules/memberships/validation';

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const t = useTranslations('Billing.invoiceStatus');
  const variant =
    status === 'paid'
      ? 'success'
      : status === 'overdue'
        ? 'destructive'
        : status === 'partially_paid'
          ? 'accent'
          : status === 'issued'
            ? 'default'
            : status === 'draft'
              ? 'secondary'
              : 'outline';
  return <Badge variant={variant}>{t(status)}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const t = useTranslations('Billing.paymentStatus');
  const variant =
    status === 'confirmed'
      ? 'success'
      : status === 'pending'
        ? 'accent'
        : status === 'failed'
          ? 'destructive'
          : 'outline';
  return <Badge variant={variant}>{t(status)}</Badge>;
}

export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  const t = useTranslations('Billing.subscriptionStatus');
  const variant =
    status === 'active'
      ? 'success'
      : status === 'pending'
        ? 'accent'
        : status === 'grace'
          ? 'accent'
          : status === 'suspended'
            ? 'destructive'
            : 'outline';
  return <Badge variant={variant}>{t(status)}</Badge>;
}

export function ChargeStatusBadge({ status }: { status: 'open' | 'invoiced' | 'cancelled' }) {
  const t = useTranslations('Billing.chargeStatus');
  const variant = status === 'open' ? 'accent' : status === 'invoiced' ? 'secondary' : 'outline';
  return <Badge variant={variant}>{t(status)}</Badge>;
}
