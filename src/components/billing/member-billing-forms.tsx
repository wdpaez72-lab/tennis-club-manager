'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Plus } from 'lucide-react';
import {
  attachDiscountAction,
  createSubscriptionAction,
  updateSubscriptionAction,
} from '@/modules/memberships/actions';
import { billOpenChargesAction, createChargeAction } from '@/modules/finance/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { SubscriptionStatus } from '@/modules/memberships/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export interface PlanOption {
  id: string;
  label: string;
}

export interface DiscountOption {
  id: string;
  label: string;
}

function FormAlert({
  status,
  message,
}: {
  status: 'idle' | 'success' | 'error';
  message?: string;
}) {
  if (status === 'idle' || !message) return null;
  if (status === 'success') {
    return (
      <Alert variant="success" role="status">
        <CircleCheck className="size-4" aria-hidden="true" />
        <AlertDescription>{message}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

/** Assign a membership plan to a member (subscriptions:assign). */
export function AssignSubscriptionForm({
  memberId,
  plans,
  defaultStartDate,
}: {
  memberId: string;
  plans: PlanOption[];
  defaultStartDate: string;
}) {
  const t = useTranslations('Subscriptions');
  const tb = useTranslations('Billing');
  const [state, formAction] = useActionState(createSubscriptionAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  if (plans.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noPlans')}</p>;
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="memberId" value={memberId} />
      <FormAlert status={state.status} message={state.message} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="sub-plan">{t('planLabel')}</Label>
          <Select id="sub-plan" name="planId" required defaultValue="">
            <option value="" disabled>
              {t('planPlaceholder')}
            </option>
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.label}
              </option>
            ))}
          </Select>
          {errors.planId ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.planId}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="sub-start">{t('startDateLabel')}</Label>
          <Input
            id="sub-start"
            name="startDate"
            type="date"
            required
            defaultValue={defaultStartDate}
            aria-invalid={errors.startDate ? true : undefined}
          />
          {errors.startDate ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.startDate}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="sub-end">
            {t('endDateLabel')}
            <span className="font-normal text-muted-foreground">({tb('optional')})</span>
          </Label>
          <Input
            id="sub-end"
            name="endDate"
            type="date"
            aria-invalid={errors.endDate ? true : undefined}
          />
          {errors.endDate ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.endDate}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="sub-billing-day">
            {t('billingDayLabel')}
            <span className="font-normal text-muted-foreground">({tb('optional')})</span>
          </Label>
          <Input
            id="sub-billing-day"
            name="billingDay"
            type="number"
            min={1}
            max={31}
            step={1}
            inputMode="numeric"
            aria-invalid={errors.billingDay ? true : undefined}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">{t('billingDayHelp')}</p>
          {errors.billingDay ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.billingDay}
            </p>
          ) : null}
        </div>
      </div>
      <SubmitButton pendingChildren={t('assigning')}>
        <Plus className="size-4" aria-hidden="true" />
        {t('submitAssign')}
      </SubmitButton>
    </form>
  );
}

/** Edit an existing subscription (subscriptions:manage). */
export function EditSubscriptionForm({
  subscription,
  memberId,
  plans,
}: {
  subscription: {
    id: string;
    planId: string;
    startDate: string;
    endDate: string | null;
    billingDay: number;
    status: SubscriptionStatus;
    nextInvoiceDate: string;
  };
  memberId: string;
  plans: PlanOption[];
}) {
  const t = useTranslations('Subscriptions');
  const tb = useTranslations('Billing');
  const [state, formAction] = useActionState(updateSubscriptionAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="subscriptionId" value={subscription.id} />
      <input type="hidden" name="memberId" value={memberId} />
      <FormAlert status={state.status} message={state.message} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-plan-${subscription.id}`}>{t('planLabel')}</Label>
          <Select
            id={`edit-plan-${subscription.id}`}
            name="planId"
            defaultValue={subscription.planId}
          >
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-status-${subscription.id}`}>{t('statusLabel')}</Label>
          <Select
            id={`edit-status-${subscription.id}`}
            name="status"
            defaultValue={subscription.status}
          >
            {(['pending', 'active', 'grace', 'suspended', 'cancelled', 'expired'] as const).map(
              (status) => (
                <option key={status} value={status}>
                  {tb(`subscriptionStatus.${status}`)}
                </option>
              ),
            )}
          </Select>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-start-${subscription.id}`}>{t('startDateLabel')}</Label>
          <Input
            id={`edit-start-${subscription.id}`}
            name="startDate"
            type="date"
            defaultValue={subscription.startDate}
            aria-invalid={errors.startDate ? true : undefined}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-end-${subscription.id}`}>{t('endDateLabel')}</Label>
          <Input
            id={`edit-end-${subscription.id}`}
            name="endDate"
            type="date"
            defaultValue={subscription.endDate ?? ''}
            aria-invalid={errors.endDate ? true : undefined}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-day-${subscription.id}`}>{t('billingDayLabel')}</Label>
          <Input
            id={`edit-day-${subscription.id}`}
            name="billingDay"
            type="number"
            min={1}
            max={31}
            step={1}
            defaultValue={subscription.billingDay}
            aria-invalid={errors.billingDay ? true : undefined}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`edit-next-${subscription.id}`}>{t('nextInvoiceDateLabel')}</Label>
          <Input
            id={`edit-next-${subscription.id}`}
            name="nextInvoiceDate"
            type="date"
            defaultValue={subscription.nextInvoiceDate}
            aria-invalid={errors.nextInvoiceDate ? true : undefined}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingChildren={t('saving')}>{t('save')}</SubmitButton>
      </div>
    </form>
  );
}

/** Apply an active membership discount to a subscription (discounts:manage). */
export function AttachDiscountForm({
  subscriptionId,
  memberId,
  options,
}: {
  subscriptionId: string;
  memberId: string;
  options: DiscountOption[];
}) {
  const t = useTranslations('Subscriptions');
  const [state, formAction] = useActionState(attachDiscountAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  if (options.length === 0) {
    return (
      <p className="text-xs leading-relaxed text-muted-foreground">{t('noDiscountsAvailable')}</p>
    );
  }

  return (
    <form action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="subscriptionId" value={subscriptionId} />
      <input type="hidden" name="memberId" value={memberId} />
      <FormAlert status={state.status} message={state.message} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor={`attach-discount-${subscriptionId}`}>{t('discountLabel')}</Label>
          <Select
            id={`attach-discount-${subscriptionId}`}
            name="discountId"
            defaultValue=""
            required
          >
            <option value="" disabled>
              {t('discountLabel')}
            </option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
          {errors.discountId ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.discountId}
            </p>
          ) : null}
        </div>
        <SubmitButton variant="outline" pendingChildren={t('applying')}>
          {t('applyDiscount')}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Manual charge form (charges:manage). */
export function ChargeForm({
  memberId,
  defaultDueDate,
}: {
  memberId: string;
  defaultDueDate: string;
}) {
  const t = useTranslations('Charges');
  const tb = useTranslations('Billing');
  const [state, formAction] = useActionState(createChargeAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="memberId" value={memberId} />
      <FormAlert status={state.status} message={state.message} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="charge-type">{t('typeLabel')}</Label>
          <Select id="charge-type" name="type" defaultValue="one_off">
            {(
              [
                'one_off',
                'class_tuition',
                'private_lesson',
                'facility_fee',
                'membership',
                'registration',
              ] as const
            ).map((type) => (
              <option key={type} value={type}>
                {tb(`chargeType.${type}`)}
              </option>
            ))}
          </Select>
          {errors.type ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.type}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="charge-due-date">{t('dueDateLabel')}</Label>
          <Input
            id="charge-due-date"
            name="dueDate"
            type="date"
            required
            defaultValue={defaultDueDate}
            aria-invalid={errors.dueDate ? true : undefined}
          />
          {errors.dueDate ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.dueDate}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="charge-description">{t('descriptionLabel')}</Label>
          <Input
            id="charge-description"
            name="description"
            required
            maxLength={300}
            placeholder={t('descriptionPlaceholder')}
            aria-invalid={errors.description ? true : undefined}
          />
          {errors.description ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.description}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="charge-amount">{t('amountLabel')}</Label>
          <Input
            id="charge-amount"
            name="amount"
            inputMode="decimal"
            required
            placeholder="50000"
            aria-invalid={errors.amountCents ? true : undefined}
          />
          {errors.amountCents ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.amountCents}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="charge-discount">{t('discountLabel')}</Label>
          <Input
            id="charge-discount"
            name="discount"
            inputMode="decimal"
            placeholder="0"
            aria-invalid={errors.discountCents ? true : undefined}
          />
          {errors.discountCents ? (
            <p className="text-sm text-destructive" role="alert">
              {errors.discountCents}
            </p>
          ) : null}
        </div>
      </div>
      <SubmitButton pendingChildren={t('creating')}>
        <Plus className="size-4" aria-hidden="true" />
        {t('submit')}
      </SubmitButton>
    </form>
  );
}

/** One-click invoice for all open charges of a member (invoices:manage). */
export function BillOpenChargesButton({ memberId }: { memberId: string }) {
  const t = useTranslations('Charges');
  const [state, formAction] = useActionState(billOpenChargesAction, initialFormActionState);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="memberId" value={memberId} />
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <SubmitButton pendingChildren={t('billing')}>{t('billOpen')}</SubmitButton>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('billHelp')}</p>
    </form>
  );
}
