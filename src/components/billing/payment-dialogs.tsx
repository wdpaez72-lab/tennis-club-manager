'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ban, CircleCheck, CreditCard } from 'lucide-react';
import {
  recordPaymentAction,
  voidInvoiceAction,
  voidPaymentAction,
} from '@/modules/finance/actions';
import { initialFormActionState } from '@/lib/action-state';
import { minorUnitsToInput } from '@/lib/money';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
      {message}
    </p>
  );
}

/**
 * Modal sheet to record a cash payment (confirmed immediately) or a bank
 * transfer (kept pending until finance confirms it). Used on the invoice detail
 * page and anywhere a payment can be recorded against an invoice or member.
 */
export function RecordPaymentDialog({
  invoiceId,
  memberId,
  defaultAmountCents,
  currency,
  triggerLabel,
  triggerVariant = 'default',
  triggerClassName,
  triggerSize,
}: {
  invoiceId?: string;
  memberId?: string;
  defaultAmountCents: number;
  currency: string;
  triggerLabel?: string;
  triggerVariant?: ButtonProps['variant'];
  triggerClassName?: string;
  triggerSize?: ButtonProps['size'];
}) {
  const t = useTranslations('InvoiceDetail.paymentModal');
  const tb = useTranslations('Billing');
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) setFormKey((key) => key + 1);
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant={triggerVariant}
          size={triggerSize}
          className={triggerClassName}
        >
          <CreditCard className="size-4" aria-hidden="true" />
          {triggerLabel ?? t('title')}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        closeLabel={tb('close')}
        className="w-full overflow-y-auto sm:max-w-md"
      >
        <SheetHeader className="pr-12">
          <SheetTitle>{t('title')}</SheetTitle>
          <SheetDescription>{t('description')}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <PaymentForm
            key={formKey}
            invoiceId={invoiceId}
            memberId={memberId}
            defaultAmountCents={defaultAmountCents}
            currency={currency}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function PaymentForm({
  invoiceId,
  memberId,
  defaultAmountCents,
  currency,
}: {
  invoiceId?: string;
  memberId?: string;
  defaultAmountCents: number;
  currency: string;
}) {
  const t = useTranslations('InvoiceDetail.paymentModal');
  const tb = useTranslations('Billing');
  const [state, formAction] = useActionState(recordPaymentAction, initialFormActionState);
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const errors = state.fieldErrors ?? {};

  if (state.status === 'success') {
    return (
      <div className="space-y-4">
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{state.message ?? t('cashSuccess')}</AlertDescription>
        </Alert>
        <SheetClose asChild>
          <Button type="button" variant="outline" className="w-full">
            {t('close')}
          </Button>
        </SheetClose>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {invoiceId ? <input type="hidden" name="invoiceId" value={invoiceId} /> : null}
      {memberId ? <input type="hidden" name="memberId" value={memberId} /> : null}
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="payment-amount">{t('amountLabel')}</Label>
        <Input
          id="payment-amount"
          name="amount"
          inputMode="decimal"
          required
          defaultValue={minorUnitsToInput(defaultAmountCents, currency)}
          aria-invalid={errors.amountCents ? true : undefined}
          aria-describedby="payment-amount-help"
        />
        <p id="payment-amount-help" className="text-xs leading-relaxed text-muted-foreground">
          {t('amountHelp')}
        </p>
        <FieldError id="payment-amount" message={errors.amountCents} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="payment-method">{t('methodLabel')}</Label>
        <Select
          id="payment-method"
          name="method"
          value={method}
          onChange={(event) => setMethod(event.target.value as 'cash' | 'bank_transfer')}
        >
          <option value="cash">{tb('paymentMethod.cash')}</option>
          <option value="bank_transfer">{tb('paymentMethod.bank_transfer')}</option>
        </Select>
        <FieldError id="payment-method" message={errors.method} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="payment-reference">
          {t('referenceLabel')}
          {method === 'cash' ? (
            <span className="font-normal text-muted-foreground">({tb('optional')})</span>
          ) : null}
        </Label>
        <Input
          id="payment-reference"
          name="reference"
          maxLength={120}
          autoComplete="off"
          required={method === 'bank_transfer'}
          aria-invalid={errors.reference ? true : undefined}
          aria-describedby={method === 'bank_transfer' ? 'payment-reference-help' : undefined}
        />
        {method === 'bank_transfer' ? (
          <p id="payment-reference-help" className="text-xs leading-relaxed text-muted-foreground">
            {t('referenceHelp')}
          </p>
        ) : null}
        <FieldError id="payment-reference" message={errors.reference} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="payment-notes">{t('notesLabel')}</Label>
        <Textarea id="payment-notes" name="notes" rows={2} maxLength={500} />
        <FieldError id="payment-notes" message={errors.notes} />
      </div>

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <SheetClose asChild>
          <Button type="button" variant="outline">
            {t('cancel')}
          </Button>
        </SheetClose>
        <SubmitButton pendingChildren={t('saving')}>{t('submit')}</SubmitButton>
      </div>
    </form>
  );
}

function VoidForm({
  action,
  hiddenName,
  hiddenValue,
  reasonLabel,
  submitLabel,
  pendingLabel,
  required,
  children,
}: {
  action: typeof voidInvoiceAction;
  hiddenName: string;
  hiddenValue: string;
  reasonLabel: string;
  submitLabel: string;
  pendingLabel: string;
  required: boolean;
  children?: React.ReactNode;
}) {
  const t = useTranslations('InvoiceDetail.paymentModal');
  const [state, formAction] = useActionState(action, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  if (state.status === 'success') {
    return (
      <div className="space-y-4">
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
        <SheetClose asChild>
          <Button type="button" variant="outline" className="w-full">
            {t('close')}
          </Button>
        </SheetClose>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {children}
      <input type="hidden" name={hiddenName} value={hiddenValue} />
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor="void-reason">{reasonLabel}</Label>
        <Textarea
          id="void-reason"
          name="reason"
          rows={3}
          maxLength={300}
          required={required}
          aria-invalid={errors.reason ? true : undefined}
        />
        <FieldError id="void-reason" message={errors.reason} />
      </div>
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <SheetClose asChild>
          <Button type="button" variant="outline">
            {t('cancel')}
          </Button>
        </SheetClose>
        <SubmitButton variant="destructive" pendingChildren={pendingLabel}>
          {submitLabel}
        </SubmitButton>
      </div>
    </form>
  );
}

export function VoidInvoiceDialog({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('InvoiceDetail');
  const tb = useTranslations('Billing');
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline">
          <Ban className="size-4" aria-hidden="true" />
          {t('voidInvoice')}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        closeLabel={tb('close')}
        className="w-full overflow-y-auto sm:max-w-md"
      >
        <SheetHeader className="pr-12">
          <SheetTitle>{t('voidInvoice')}</SheetTitle>
          <SheetDescription>{t('voidReasonLabel')}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <VoidForm
            action={voidInvoiceAction}
            hiddenName="invoiceId"
            hiddenValue={invoiceId}
            reasonLabel={t('voidInvoiceReason')}
            submitLabel={t('voidInvoiceSubmit')}
            pendingLabel={t('voidingInvoice')}
            required
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function VoidPaymentDialog({
  paymentId,
  reasonRequired,
  triggerLabel,
}: {
  paymentId: string;
  reasonRequired: boolean;
  triggerLabel?: string;
}) {
  const t = useTranslations('Payments');
  const tb = useTranslations('Billing');
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Ban className="size-4" aria-hidden="true" />
          {triggerLabel ?? t('void')}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        closeLabel={tb('close')}
        className="w-full overflow-y-auto sm:max-w-md"
      >
        <SheetHeader className="pr-12">
          <SheetTitle>{t('voidTitle')}</SheetTitle>
          <SheetDescription>{t('voidReasonHelp')}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <VoidForm
            action={voidPaymentAction}
            hiddenName="paymentId"
            hiddenValue={paymentId}
            reasonLabel={t('voidReason')}
            submitLabel={t('voidSubmit')}
            pendingLabel={t('voiding')}
            required={reasonRequired}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
