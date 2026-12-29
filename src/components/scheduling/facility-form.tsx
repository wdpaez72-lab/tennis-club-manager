'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createFacilityAction, updateFacilityAction } from '@/modules/scheduling/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { FacilityType } from '@/modules/scheduling/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface FacilityFormValues {
  name: string;
  facilityType: FacilityType;
  surface: string;
  indoor: boolean;
  hourlyFee: string;
  active: boolean;
  notes: string;
}

export const EMPTY_FACILITY_FORM: FacilityFormValues = {
  name: '',
  facilityType: 'court',
  surface: '',
  indoor: false,
  hourlyFee: '',
  active: true,
  notes: '',
};

export function FacilityForm({
  mode,
  facilityId,
  defaultValues,
}: {
  mode: 'create' | 'edit';
  facilityId?: string;
  defaultValues?: Partial<FacilityFormValues>;
}) {
  const t = useTranslations('Facilities.form');
  const tf = useTranslations('Facilities');
  const ts = useTranslations('Scheduling');
  const values = { ...EMPTY_FACILITY_FORM, ...defaultValues };
  const [state, formAction] = useActionState(
    mode === 'create' ? createFacilityAction : updateFacilityAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};
  const [facilityType, setFacilityType] = useState<FacilityType>(values.facilityType);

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
            <input type="hidden" name="facilityId" value={facilityId ?? ''} />
          ) : null}
          <p className="text-xs text-muted-foreground">{ts('requiredHint')}</p>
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
              <Label htmlFor="facility-name">{t('name')}</Label>
              <Input
                id="facility-name"
                name="name"
                defaultValue={values.name}
                required
                maxLength={100}
                placeholder={t('namePlaceholder')}
                aria-invalid={errors.name ? true : undefined}
              />
              {error('name')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="facility-type">{t('facilityType')}</Label>
              <Select
                id="facility-type"
                name="facilityType"
                value={facilityType}
                onChange={(event) => setFacilityType(event.target.value as FacilityType)}
              >
                {(['court', 'field', 'track', 'room', 'other'] as const).map((type) => (
                  <option key={type} value={type}>
                    {ts(`facilityType.${type}`)}
                  </option>
                ))}
              </Select>
              {error('facilityType')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="facility-surface">{t('surface')}</Label>
              <Input
                id="facility-surface"
                name="surface"
                defaultValue={values.surface}
                maxLength={80}
                placeholder={t('surfacePlaceholder')}
              />
              {error('surface')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="facility-fee">{t('hourlyFee')}</Label>
              <Input
                id="facility-fee"
                name="hourlyFee"
                inputMode="decimal"
                defaultValue={values.hourlyFee}
                placeholder="60000"
                aria-invalid={errors.hourlyFeeCents ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{t('hourlyFeeHelp')}</p>
              {error('hourlyFeeCents')}
            </div>
            <div className="min-w-0 space-y-2 md:col-span-2">
              <Label htmlFor="facility-notes">{t('notes')}</Label>
              <Textarea
                id="facility-notes"
                name="notes"
                rows={2}
                defaultValue={values.notes}
                maxLength={500}
              />
            </div>
            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
              <input
                id="facility-indoor"
                type="checkbox"
                name="indoor"
                defaultChecked={values.indoor}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <Label htmlFor="facility-indoor">{t('indoor')}</Label>
            </div>
            <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
              <input
                id="facility-active"
                type="checkbox"
                name="active"
                defaultChecked={values.active}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="facility-active">{t('active')}</Label>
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
          <Link href="/facilities" className={buttonVariants({ variant: 'outline' })}>
            {tf('backToFacilities')}
          </Link>
        </CardFooter>
      </Card>
    </form>
  );
}
