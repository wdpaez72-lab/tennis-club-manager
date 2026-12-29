'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createDiscountAction, updateDiscountAction } from '@/modules/memberships/actions';
import { initialFormActionState } from '@/lib/action-state';
import type {
  DiscountCategory,
  DiscountScope,
  DiscountType,
} from '@/modules/memberships/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface DiscountPlanOption {
  id: string;
  name: string;
}

export interface DiscountFormValues {
  name: string;
  reason: string;
  type: DiscountType;
  value: string;
  scope: DiscountScope;
  planId: string;
  category: DiscountCategory;
  active: boolean;
}

export const EMPTY_DISCOUNT_FORM: DiscountFormValues = {
  name: '',
  reason: '',
  type: 'percentage',
  value: '',
  scope: 'membership_plan',
  planId: '',
  category: 'promo',
  active: true,
};

function Field({
  id,
  label,
  error,
  help,
  optional,
  optionalLabel,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  help?: string;
  optional?: boolean;
  optionalLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>
        {label}
        {optional && optionalLabel ? (
          <span className="font-normal text-muted-foreground">({optionalLabel})</span>
        ) : null}
      </Label>
      {children}
      {help ? <p className="text-xs leading-relaxed text-muted-foreground">{help}</p> : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function DiscountForm({
  mode,
  discountId,
  plans,
  defaultValues,
}: {
  mode: 'create' | 'edit';
  discountId?: string;
  plans: DiscountPlanOption[];
  defaultValues?: Partial<DiscountFormValues>;
}) {
  const t = useTranslations('DiscountForm');
  const tb = useTranslations('Billing');
  const values = { ...EMPTY_DISCOUNT_FORM, ...defaultValues };
  const [type, setType] = useState<DiscountType>(values.type);
  const [scope, setScope] = useState<DiscountScope>(values.scope);
  const [state, formAction] = useActionState(
    mode === 'create' ? createDiscountAction : updateDiscountAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} noValidate>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('sectionTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {mode === 'edit' ? (
            <input type="hidden" name="discountId" value={discountId ?? ''} />
          ) : null}
          <p className="text-xs leading-relaxed text-muted-foreground">{tb('requiredHint')}</p>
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
            <Field id="discount-name" label={t('name')} error={errors.name}>
              <Input
                id="discount-name"
                name="name"
                defaultValue={values.name}
                required
                maxLength={100}
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
              />
            </Field>
            <Field id="discount-reason" label={t('reason')} error={errors.reason}>
              <Textarea
                id="discount-reason"
                name="reason"
                rows={2}
                defaultValue={values.reason}
                required
                maxLength={300}
                aria-invalid={errors.reason ? true : undefined}
              />
            </Field>
            <Field id="discount-type" label={t('type')} error={errors.type}>
              <Select
                id="discount-type"
                name="type"
                value={type}
                onChange={(event) => setType(event.target.value as DiscountType)}
              >
                <option value="percentage">{tb('discountType.percentage')}</option>
                <option value="fixed">{tb('discountType.fixed')}</option>
              </Select>
            </Field>
            <Field
              id="discount-value"
              label={type === 'percentage' ? t('valuePercent') : t('valueFixed')}
              error={errors.value}
              help={type === 'percentage' ? t('helpPercent') : t('helpFixed')}
            >
              <Input
                id="discount-value"
                name="value"
                inputMode="decimal"
                defaultValue={values.value}
                required
                placeholder={type === 'percentage' ? '50' : '20000'}
                aria-invalid={errors.value ? true : undefined}
              />
            </Field>
            <Field id="discount-scope" label={t('scope')} error={errors.scope}>
              <Select
                id="discount-scope"
                name="scope"
                value={scope}
                onChange={(event) => setScope(event.target.value as DiscountScope)}
              >
                <option value="membership_plan">{tb('discountScope.membership_plan')}</option>
                <option value="program">{tb('discountScope.program')}</option>
                <option value="one_off">{tb('discountScope.one_off')}</option>
              </Select>
            </Field>
            <Field
              id="discount-plan"
              label={t('plan')}
              error={errors.planId}
              optional
              optionalLabel={tb('optional')}
            >
              <Select
                id="discount-plan"
                name="planId"
                defaultValue={values.planId}
                disabled={scope !== 'membership_plan'}
              >
                <option value="">{t('planNone')}</option>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="discount-category" label={t('category')} error={errors.category}>
              <Select id="discount-category" name="category" defaultValue={values.category}>
                <option value="promo">{tb('discountCategory.promo')}</option>
                <option value="scholarship">{tb('discountCategory.scholarship')}</option>
                <option value="other">{tb('discountCategory.other')}</option>
              </Select>
            </Field>
            <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 md:col-span-2">
              <input
                id="discount-active"
                type="checkbox"
                name="active"
                defaultChecked={values.active}
                className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
              />
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="discount-active">{t('active')}</Label>
                <p className="text-xs leading-relaxed text-muted-foreground">{t('activeHelp')}</p>
              </div>
            </div>
          </div>
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          <SubmitButton pendingChildren={mode === 'create' ? t('creating') : t('saving')}>
            <Save className="size-4" aria-hidden="true" />
            {mode === 'create' ? t('submitCreate') : t('submitUpdate')}
          </SubmitButton>
          <Link href="/discounts" className={buttonVariants({ variant: 'outline' })}>
            {t('backToDiscounts')}
          </Link>
        </CardFooter>
      </Card>
    </form>
  );
}
