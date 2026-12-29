'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, Save } from 'lucide-react';
import { updateSettingsAction } from '@/modules/organizations/actions';
import { initialSettingsActionState } from '@/modules/organizations/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface SettingsFormValues {
  name: string;
  contactEmail: string;
  contactPhone: string;
  bookingHorizonDays: number;
  cancellationWindowHours: number;
  waitlistOfferExpiryHours: number;
  gracePeriodDays: number;
  reminderLeadHours: number;
}

interface FieldShellProps {
  id: keyof SettingsFormValues;
  label: string;
  error?: string;
  children: React.ReactNode;
}

function FieldShell({ id, label, error, children }: FieldShellProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Edit form for club identity and scheduling defaults (admin only). */
export function SettingsForm({ defaultValues }: { defaultValues: SettingsFormValues }) {
  const t = useTranslations('Settings');
  const tc = useTranslations('Common');
  const [state, formAction, isPending] = useActionState(
    updateSettingsAction,
    initialSettingsActionState,
  );
  const errors = state.fieldErrors ?? {};

  const describedBy = (field: keyof SettingsFormValues) =>
    errors[field] ? `${field}-error` : undefined;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      {state.status === 'success' ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <FieldShell id="name" label={t('nameLabel')} error={errors.name}>
        <Input
          id="name"
          name="name"
          type="text"
          defaultValue={defaultValues.name}
          required
          autoComplete="organization"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy('name')}
        />
      </FieldShell>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FieldShell id="contactEmail" label={t('contactEmailLabel')} error={errors.contactEmail}>
          <Input
            id="contactEmail"
            name="contactEmail"
            type="email"
            inputMode="email"
            defaultValue={defaultValues.contactEmail}
            placeholder={t('contactEmailPlaceholder')}
            autoComplete="email"
            aria-invalid={errors.contactEmail ? true : undefined}
            aria-describedby={describedBy('contactEmail')}
          />
        </FieldShell>
        <FieldShell id="contactPhone" label={t('contactPhoneLabel')} error={errors.contactPhone}>
          <Input
            id="contactPhone"
            name="contactPhone"
            type="tel"
            inputMode="tel"
            defaultValue={defaultValues.contactPhone}
            placeholder={t('contactPhonePlaceholder')}
            autoComplete="tel"
            aria-invalid={errors.contactPhone ? true : undefined}
            aria-describedby={describedBy('contactPhone')}
          />
        </FieldShell>
      </div>

      <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
        <p className="text-sm font-medium">{t('sectionsRules')}</p>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FieldShell
            id="bookingHorizonDays"
            label={t('bookingHorizonLabel')}
            error={errors.bookingHorizonDays}
          >
            <Input
              id="bookingHorizonDays"
              name="bookingHorizonDays"
              type="number"
              inputMode="numeric"
              min={1}
              max={365}
              step={1}
              defaultValue={defaultValues.bookingHorizonDays}
              required
              aria-invalid={errors.bookingHorizonDays ? true : undefined}
              aria-describedby={describedBy('bookingHorizonDays')}
            />
          </FieldShell>
          <FieldShell
            id="cancellationWindowHours"
            label={t('cancellationWindowLabel')}
            error={errors.cancellationWindowHours}
          >
            <Input
              id="cancellationWindowHours"
              name="cancellationWindowHours"
              type="number"
              inputMode="numeric"
              min={0}
              max={720}
              step={1}
              defaultValue={defaultValues.cancellationWindowHours}
              required
              aria-invalid={errors.cancellationWindowHours ? true : undefined}
              aria-describedby={describedBy('cancellationWindowHours')}
            />
          </FieldShell>
          <FieldShell
            id="waitlistOfferExpiryHours"
            label={t('waitlistOfferExpiryLabel')}
            error={errors.waitlistOfferExpiryHours}
          >
            <Input
              id="waitlistOfferExpiryHours"
              name="waitlistOfferExpiryHours"
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              step={1}
              defaultValue={defaultValues.waitlistOfferExpiryHours}
              required
              aria-invalid={errors.waitlistOfferExpiryHours ? true : undefined}
              aria-describedby={describedBy('waitlistOfferExpiryHours')}
            />
          </FieldShell>
          <FieldShell
            id="gracePeriodDays"
            label={t('gracePeriodLabel')}
            error={errors.gracePeriodDays}
          >
            <Input
              id="gracePeriodDays"
              name="gracePeriodDays"
              type="number"
              inputMode="numeric"
              min={0}
              max={90}
              step={1}
              defaultValue={defaultValues.gracePeriodDays}
              required
              aria-invalid={errors.gracePeriodDays ? true : undefined}
              aria-describedby={describedBy('gracePeriodDays')}
            />
          </FieldShell>
          <FieldShell
            id="reminderLeadHours"
            label={t('reminderLeadLabel')}
            error={errors.reminderLeadHours}
          >
            <Input
              id="reminderLeadHours"
              name="reminderLeadHours"
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              step={1}
              defaultValue={defaultValues.reminderLeadHours}
              required
              aria-invalid={errors.reminderLeadHours ? true : undefined}
              aria-describedby={describedBy('reminderLeadHours')}
            />
          </FieldShell>
        </div>
      </div>

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Save className="size-4" aria-hidden="true" />
        )}
        {isPending ? tc('saving') : tc('save')}
      </Button>
    </form>
  );
}
