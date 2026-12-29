'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createProgramAction, updateProgramAction } from '@/modules/scheduling/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { BillingCadence, ProgramKind } from '@/modules/scheduling/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface ProgramFormValues {
  kind: ProgramKind;
  name: string;
  description: string;
  facilityId: string;
  coachUserId: string;
  capacity: string;
  price: string;
  billingCadence: BillingCadence;
  startDate: string;
  endDate: string;
  recurrenceWeekday: string;
  startTime: string;
  endTime: string;
  bookingHorizonDays: string;
  cancellationWindowHours: string;
  waitlistEnabled: boolean;
  waitlistOfferExpiryHours: string;
  active: boolean;
}

export interface NamedOption {
  id: string;
  label: string;
}

export const EMPTY_PROGRAM_FORM: ProgramFormValues = {
  kind: 'group_class',
  name: '',
  description: '',
  facilityId: '',
  coachUserId: '',
  capacity: '',
  price: '',
  billingCadence: 'one_time',
  startDate: '',
  endDate: '',
  recurrenceWeekday: '',
  startTime: '',
  endTime: '',
  bookingHorizonDays: '',
  cancellationWindowHours: '',
  waitlistEnabled: true,
  waitlistOfferExpiryHours: '',
  active: true,
};

const KINDS: ProgramKind[] = [
  'group_class',
  'clinic',
  'camp',
  'event',
  'private_lesson',
  'facility_reservation',
];
const CADENCES: BillingCadence[] = ['one_time', 'monthly', 'term', 'package'];
const SESSION_KINDS: ProgramKind[] = ['group_class', 'clinic', 'camp', 'event'];

export function ProgramForm({
  mode,
  programId,
  facilities,
  coaches,
  clubDefaults,
  defaultValues,
}: {
  mode: 'create' | 'edit';
  programId?: string;
  facilities: NamedOption[];
  coaches: NamedOption[];
  clubDefaults: { horizonDays: number; cancellationHours: number; offerHours: number };
  defaultValues?: Partial<ProgramFormValues>;
}) {
  const t = useTranslations('ProgramForm');
  const ts = useTranslations('Scheduling');
  const values = { ...EMPTY_PROGRAM_FORM, ...defaultValues };
  const [kind, setKind] = useState<ProgramKind>(values.kind);
  const [state, formAction] = useActionState(
    mode === 'create' ? createProgramAction : updateProgramAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};
  const err = (key: string) =>
    errors[key] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[key]}
      </p>
    ) : null;
  const isSessionKind = SESSION_KINDS.includes(kind);

  return (
    <form action={formAction} noValidate>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('sectionGeneral')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {mode === 'edit' ? (
            <input type="hidden" name="programId" value={programId ?? ''} />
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
              <Label htmlFor="program-name">{t('name')}</Label>
              <Input
                id="program-name"
                name="name"
                defaultValue={values.name}
                required
                maxLength={120}
                placeholder={t('namePlaceholder')}
                aria-invalid={errors.name ? true : undefined}
              />
              {err('name')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-kind">{t('kind')}</Label>
              <Select
                id="program-kind"
                name="kind"
                value={kind}
                onChange={(event) => setKind(event.target.value as ProgramKind)}
              >
                {KINDS.map((value) => (
                  <option key={value} value={value}>
                    {ts(`programKind.${value}`)}
                  </option>
                ))}
              </Select>
              {err('kind')}
            </div>
            <div className="min-w-0 space-y-2 md:col-span-2">
              <Label htmlFor="program-description">{t('description')}</Label>
              <Textarea
                id="program-description"
                name="description"
                rows={2}
                defaultValue={values.description}
                maxLength={1500}
              />
              {err('description')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-facility">{t('facility')}</Label>
              <Select id="program-facility" name="facilityId" defaultValue={values.facilityId}>
                <option value="">{t('facilityNone')}</option>
                {facilities.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
              {facilities.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('noFacilities')}</p>
              ) : null}
              {err('facilityId')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-coach">{t('coach')}</Label>
              <Select id="program-coach" name="coachUserId" defaultValue={values.coachUserId}>
                <option value="">{t('coachNone')}</option>
                {coaches.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
              {coaches.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('noCoaches')}</p>
              ) : null}
              {err('coachUserId')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-capacity">{t('capacity')}</Label>
              <Input
                id="program-capacity"
                name="capacity"
                type="number"
                min={1}
                max={1000}
                step={1}
                defaultValue={values.capacity}
                placeholder="6"
                aria-invalid={errors.capacity ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{t('capacityHelp')}</p>
              {err('capacity')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-price">{t('price')}</Label>
              <Input
                id="program-price"
                name="price"
                inputMode="decimal"
                defaultValue={values.price}
                placeholder="120000"
                aria-invalid={errors.priceCents ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{t('priceHelp')}</p>
              {err('priceCents')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-cadence">{t('billingCadence')}</Label>
              <Select
                id="program-cadence"
                name="billingCadence"
                defaultValue={values.billingCadence}
              >
                {CADENCES.map((cadence) => (
                  <option key={cadence} value={cadence}>
                    {ts(`cadence.${cadence}`)}
                  </option>
                ))}
              </Select>
              {err('billingCadence')}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6 min-w-0">
        <CardHeader>
          <CardTitle>{t('sectionSchedule')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs leading-relaxed text-muted-foreground">{t('scheduleHelp')}</p>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-start-date">{t('startDate')}</Label>
              <Input
                id="program-start-date"
                name="startDate"
                type="date"
                defaultValue={values.startDate}
                required
                aria-invalid={errors.startDate ? true : undefined}
              />
              {err('startDate')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-end-date">{t('endDate')}</Label>
              <Input
                id="program-end-date"
                name="endDate"
                type="date"
                defaultValue={values.endDate}
                aria-invalid={errors.endDate ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{t('endDateHelp')}</p>
              {err('endDate')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-weekday">{t('recurrenceWeekday')}</Label>
              <Select
                id="program-weekday"
                name="recurrenceWeekday"
                defaultValue={values.recurrenceWeekday}
                disabled={kind !== 'group_class'}
              >
                <option value="">{t('recurrenceWeekdayAuto')}</option>
                {(['0', '1', '2', '3', '4', '5', '6'] as const).map((day) => (
                  <option key={day} value={day}>
                    {ts(`weekdays.${day}`)}
                  </option>
                ))}
              </Select>
              {kind !== 'group_class' ? (
                <p className="text-xs text-muted-foreground">
                  {kind === 'private_lesson' || kind === 'facility_reservation'
                    ? ts('programKind.private_lesson')
                    : t('endDateHelp')}
                </p>
              ) : null}
              {err('recurrenceWeekday')}
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-3">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="program-start-time">{t('startTime')}</Label>
                <Input
                  id="program-start-time"
                  name="startTime"
                  type="time"
                  defaultValue={values.startTime}
                  aria-invalid={errors.startTime ? true : undefined}
                />
                {err('startTime')}
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="program-end-time">{t('endTime')}</Label>
                <Input
                  id="program-end-time"
                  name="endTime"
                  type="time"
                  defaultValue={values.endTime}
                  aria-invalid={errors.endTime ? true : undefined}
                />
                {err('endTime')}
              </div>
            </div>
          </div>
          {!isSessionKind ? (
            <p className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
              {ts('programKind.private_lesson')} / {ts('programKind.facility_reservation')}: no
              generan sesiones; se reservan desde «Nueva reserva».
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card className="mt-6 min-w-0">
        <CardHeader>
          <CardTitle>{t('sectionPolicy')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-horizon">{t('bookingHorizonDays')}</Label>
              <Input
                id="program-horizon"
                name="bookingHorizonDays"
                type="number"
                min={0}
                max={365}
                step={1}
                defaultValue={values.bookingHorizonDays}
                placeholder={String(clubDefaults.horizonDays)}
                aria-invalid={errors.bookingHorizonDays ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('horizonHelp', { days: clubDefaults.horizonDays })}
              </p>
              {err('bookingHorizonDays')}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-cancellation">{t('cancellationWindowHours')}</Label>
              <Input
                id="program-cancellation"
                name="cancellationWindowHours"
                type="number"
                min={0}
                max={720}
                step={1}
                defaultValue={values.cancellationWindowHours}
                placeholder={String(clubDefaults.cancellationHours)}
                aria-invalid={errors.cancellationWindowHours ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('cancellationHelp', { hours: clubDefaults.cancellationHours })}
              </p>
              {err('cancellationWindowHours')}
            </div>
            <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
              <input
                id="program-waitlist"
                type="checkbox"
                name="waitlistEnabled"
                defaultChecked={values.waitlistEnabled}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <Label htmlFor="program-waitlist">{t('waitlistEnabled')}</Label>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="program-offer">{t('waitlistOfferExpiryHours')}</Label>
              <Input
                id="program-offer"
                name="waitlistOfferExpiryHours"
                type="number"
                min={1}
                max={720}
                step={1}
                defaultValue={values.waitlistOfferExpiryHours}
                placeholder={String(clubDefaults.offerHours)}
                aria-invalid={errors.waitlistOfferExpiryHours ? true : undefined}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('waitlistHelp', { hours: clubDefaults.offerHours })}
              </p>
              {err('waitlistOfferExpiryHours')}
            </div>
            <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 md:col-span-2">
              <input
                id="program-active"
                type="checkbox"
                name="active"
                defaultChecked={values.active}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="program-active">{t('active')}</Label>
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
          <Link href="/programs" className={buttonVariants({ variant: 'outline' })}>
            {t('backToPrograms')}
          </Link>
        </CardFooter>
      </Card>
    </form>
  );
}
