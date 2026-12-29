'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Paperclip, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createExpenseAction, updateExpenseAction } from '@/modules/expenses/actions';
import { initialFormActionState } from '@/lib/action-state';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHODS,
  type ExpenseCategory,
  type ExpensePaymentMethod,
} from '@/modules/expenses/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface ExpenseFormValues {
  category: ExpenseCategory;
  vendor: string;
  description: string;
  amount: string;
  expenseDate: string;
  paymentMethod: ExpensePaymentMethod;
  reference: string;
  notes: string;
}

export interface ExpenseFormProps {
  mode: 'create' | 'edit';
  expenseId?: string;
  currency: string;
  defaultValues: ExpenseFormValues;
  /** Existing receipt file name when editing an expense that has an attachment. */
  currentReceiptName?: string | null;
}

export function ExpenseForm({
  mode,
  expenseId,
  currency,
  defaultValues,
  currentReceiptName,
}: ExpenseFormProps) {
  const t = useTranslations('Expenses.form');
  const te = useTranslations('Expenses');
  const [state, formAction] = useActionState(
    mode === 'create' ? createExpenseAction : updateExpenseAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};

  const error = (name: string) =>
    errors[name] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[name]}
      </p>
    ) : null;

  return (
    <form action={formAction} noValidate>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('sectionTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {mode === 'edit' ? (
            <input type="hidden" name="expenseId" value={expenseId ?? ''} />
          ) : null}
          {state.status === 'error' && state.message ? (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          {state.status === 'success' && state.message ? (
            <Alert variant="success" role="status">
              <CircleCheck className="size-4" aria-hidden="true" />
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-vendor">{t('vendor')}</Label>
              <Input
                id="expense-vendor"
                name="vendor"
                defaultValue={defaultValues.vendor}
                required
                maxLength={120}
                placeholder={t('vendorPlaceholder')}
                aria-invalid={errors.vendor ? true : undefined}
              />
              {error('vendor')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-category">{t('category')}</Label>
              <Select
                id="expense-category"
                name="category"
                defaultValue={defaultValues.category}
                aria-invalid={errors.category ? true : undefined}
              >
                {EXPENSE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {te(`categories.${category}`)}
                  </option>
                ))}
              </Select>
              {error('category')}
            </div>
            <div className="min-w-0 space-y-2 md:col-span-2">
              <Label htmlFor="expense-description">{t('description')}</Label>
              <Textarea
                id="expense-description"
                name="description"
                rows={2}
                defaultValue={defaultValues.description}
                required
                maxLength={300}
                placeholder={t('descriptionPlaceholder')}
                aria-invalid={errors.description ? true : undefined}
              />
              {error('description')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-amount">{t('amount', { currency })}</Label>
              <Input
                id="expense-amount"
                name="amount"
                inputMode="decimal"
                defaultValue={defaultValues.amount}
                required
                placeholder="0"
                aria-invalid={errors.amountCents ? true : undefined}
              />
              {error('amountCents')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-date">{t('expenseDate')}</Label>
              <Input
                id="expense-date"
                name="expenseDate"
                type="date"
                defaultValue={defaultValues.expenseDate}
                required
                aria-invalid={errors.expenseDate ? true : undefined}
              />
              {error('expenseDate')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-method">{t('paymentMethod')}</Label>
              <Select
                id="expense-method"
                name="paymentMethod"
                defaultValue={defaultValues.paymentMethod}
                aria-invalid={errors.paymentMethod ? true : undefined}
              >
                {EXPENSE_PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {te(`methods.${method}`)}
                  </option>
                ))}
              </Select>
              {error('paymentMethod')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="expense-reference">{t('reference')}</Label>
              <Input
                id="expense-reference"
                name="reference"
                defaultValue={defaultValues.reference}
                maxLength={120}
                aria-invalid={errors.reference ? true : undefined}
              />
              {error('reference')}
            </div>
            <div className="min-w-0 space-y-2 md:col-span-2">
              <Label htmlFor="expense-notes">{t('notes')}</Label>
              <Textarea
                id="expense-notes"
                name="notes"
                rows={2}
                defaultValue={defaultValues.notes}
                maxLength={600}
                aria-invalid={errors.notes ? true : undefined}
              />
              {error('notes')}
            </div>
            <div className="min-w-0 space-y-2 md:col-span-2">
              <Label htmlFor="expense-receipt">{t('receipt')}</Label>
              <Input
                id="expense-receipt"
                name="receipt"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-secondary-foreground"
                aria-invalid={errors.attachmentId || errors.receipt ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{t('receiptHelp')}</p>
              {error('attachmentId')}
              {error('receipt')}
              {currentReceiptName ? (
                <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5">
                  <p className="flex min-w-0 items-center gap-2 text-sm">
                    <Paperclip
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 break-words">
                      {t('currentReceipt', { name: currentReceiptName })}
                    </span>
                  </p>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="removeReceipt"
                      className="size-4 shrink-0 accent-primary"
                    />
                    <span>{t('removeReceipt')}</span>
                  </label>
                </div>
              ) : null}
            </div>
          </div>
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          <SubmitButton pendingChildren={mode === 'create' ? t('creating') : t('saving')}>
            <Save className="size-4" aria-hidden="true" />
            {mode === 'create' ? t('submitCreate') : t('submitUpdate')}
          </SubmitButton>
          <Link href="/expenses" className={buttonVariants({ variant: 'outline' })}>
            {t('back')}
          </Link>
        </CardFooter>
      </Card>
    </form>
  );
}
