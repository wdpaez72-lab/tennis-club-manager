'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FilePlus2 } from 'lucide-react';
import { createInvoiceAction } from '@/modules/finance/actions';
import { initialFormActionState } from '@/lib/action-state';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';
import { Link } from '@/i18n/navigation';
import type { ChargeType } from '@/modules/finance/validation';

export interface OpenChargeOption {
  id: string;
  description: string;
  type: ChargeType;
  amountCents: number;
  discountCents: number;
  dueDate: string;
}

/** Create an invoice from selected open charges (invoices:manage). */
export function NewInvoiceForm({
  memberId,
  charges,
  locale,
  currency,
  defaultIssueDate,
}: {
  memberId: string;
  charges: OpenChargeOption[];
  locale: string;
  currency: string;
  defaultIssueDate: string;
}) {
  const t = useTranslations('NewInvoice');
  const tb = useTranslations('Billing');
  const [state, formAction] = useActionState(createInvoiceAction, initialFormActionState);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(charges.map((charge) => charge.id)),
  );
  const errors = state.fieldErrors ?? {};
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const selectedTotal = charges
    .filter((charge) => selected.has(charge.id))
    .reduce((total, charge) => total + charge.amountCents - charge.discountCents, 0);

  function toggle(chargeId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(chargeId)) next.delete(chargeId);
      else next.add(chargeId);
      return next;
    });
  }

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="memberId" value={memberId} />
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <div className="min-w-0 space-y-2">
        <p className="text-sm font-medium">{t('chargesLabel')}</p>
        <ul className="space-y-2">
          {charges.map((charge) => {
            const checked = selected.has(charge.id);
            return (
              <li key={charge.id}>
                <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-muted/40">
                  <input
                    type="checkbox"
                    name="chargeIds"
                    value={charge.id}
                    checked={checked}
                    onChange={() => toggle(charge.id)}
                    className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
                  />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium break-words">
                      {charge.description}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {tb(`chargeType.${charge.type}`)} · {formatDateOnly(charge.dueDate, locale)}
                      {charge.discountCents > 0 ? ` · - ${money(charge.discountCents)}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {money(charge.amountCents - charge.discountCents)}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {errors.chargeIds ? (
          <p className="text-sm text-destructive" role="alert">
            {errors.chargeIds}
          </p>
        ) : null}
        <p className="text-sm font-medium">
          {t('totalSelected', { amount: money(selectedTotal) })}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="invoice-issue-date">
            {t('issueDateLabel')}
            <span className="font-normal text-muted-foreground">({tb('optional')})</span>
          </Label>
          <Input
            id="invoice-issue-date"
            name="issueDate"
            type="date"
            defaultValue={defaultIssueDate}
            aria-invalid={errors.issueDate ? true : undefined}
          />
          {errors.issueDate ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.issueDate}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="invoice-due-date">
            {t('dueDateLabel')}
            <span className="font-normal text-muted-foreground">({tb('optional')})</span>
          </Label>
          <Input
            id="invoice-due-date"
            name="dueDate"
            type="date"
            aria-invalid={errors.dueDate ? true : undefined}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">{t('dueDateHelp')}</p>
          {errors.dueDate ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.dueDate}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
        <input
          id="invoice-draft"
          type="checkbox"
          name="asDraft"
          className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
        />
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="invoice-draft">{t('asDraftLabel')}</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('asDraftHelp')}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingChildren={t('creating')}>
          <FilePlus2 className="size-4" aria-hidden="true" />
          {t('submit')}
        </SubmitButton>
        <Link href="/invoices" className={buttonVariants({ variant: 'outline' })}>
          {t('backToInvoices')}
        </Link>
      </div>
    </form>
  );
}
