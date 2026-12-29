'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createPlanAction, updatePlanAction } from '@/modules/memberships/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { BillingPeriod } from '@/modules/memberships/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface PlanFormValues {
  name: string;
  description: string;
  price: string;
  billingPeriod: BillingPeriod;
  joiningFee: string;
  gracePeriodDays: string;
  active: boolean;
}

export const EMPTY_PLAN_FORM: PlanFormValues = {
  name: '',
  description: '',
  price: '',
  billingPeriod: 'monthly',
  joiningFee: '',
  gracePeriodDays: '',
  active: true,
};

function Field({
  id,
  label,
  error,
  optional,
  optionalLabel,
  help,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  optional?: boolean;
  optionalLabel?: string;
  help?: string;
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

export function PlanForm({
  mode,
  planId,
  defaultValues,
}: {
  mode: 'create' | 'edit';
  planId?: string;
  defaultValues?: Partial<PlanFormValues>;
}) {
  const t = useTranslations('PlanForm');
  const tb = useTranslations('Billing');
  const values = { ...EMPTY_PLAN_FORM, ...defaultValues };
  const [state, formAction] = useActionState(
    mode === 'create' ? createPlanAction : updatePlanAction,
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
          {mode === 'edit' ? <input type="hidden" name="planId" value={planId ?? ''} /> : null}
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
            <Field id="plan-name" label={t('name')} error={errors.name}>
              <Input
                id="plan-name"
                name="name"
                defaultValue={values.name}
                required
                maxLength={100}
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
              />
            </Field>
            <Field
              id="plan-price"
              label={t('price')}
              error={errors.priceCents}
              help={t('priceHelp')}
            >
              <Input
                id="plan-price"
                name="price"
                inputMode="decimal"
                defaultValue={values.price}
                required
                placeholder="180000"
                aria-invalid={errors.priceCents ? true : undefined}
              />
            </Field>
            <Field id="plan-description" label={t('description')} error={errors.description}>
              <Textarea
                id="plan-description"
                name="description"
                rows={3}
                defaultValue={values.description}
                maxLength={600}
              />
            </Field>
            <div className="min-w-0 space-y-5">
              <Field id="plan-period" label={t('billingPeriod')} error={errors.billingPeriod}>
                <Select id="plan-period" name="billingPeriod" defaultValue={values.billingPeriod}>
                  <option value="monthly">{tb('billingPeriod.monthly')}</option>
                  <option value="annual">{tb('billingPeriod.annual')}</option>
                </Select>
              </Field>
              <Field
                id="plan-joining-fee"
                label={t('joiningFee')}
                error={errors.joiningFeeCents}
                help={t('joiningFeeHelp')}
                optional
                optionalLabel={tb('optional')}
              >
                <Input
                  id="plan-joining-fee"
                  name="joiningFee"
                  inputMode="decimal"
                  defaultValue={values.joiningFee}
                  placeholder="0"
                  aria-invalid={errors.joiningFeeCents ? true : undefined}
                />
              </Field>
            </div>
            <Field
              id="plan-grace"
              label={t('gracePeriodDays')}
              error={errors.gracePeriodDays}
              help={t('gracePeriodHelp')}
            >
              <Input
                id="plan-grace"
                name="gracePeriodDays"
                type="number"
                min={0}
                max={90}
                step={1}
                defaultValue={values.gracePeriodDays}
                placeholder="5"
                aria-invalid={errors.gracePeriodDays ? true : undefined}
              />
            </Field>
            <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 md:col-span-2">
              <input
                id="plan-active"
                type="checkbox"
                name="active"
                defaultChecked={values.active}
                className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
              />
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="plan-active">{t('active')}</Label>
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
          <Link href="/plans" className={buttonVariants({ variant: 'outline' })}>
            {t('backToPlans')}
          </Link>
        </CardFooter>
      </Card>
    </form>
  );
}
