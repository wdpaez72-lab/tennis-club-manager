'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarPlus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createBookingAction } from '@/modules/scheduling/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { BookingKind } from '@/modules/scheduling/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface BookingMemberOption {
  id: string;
  label: string;
}

export interface BookingProgramOption {
  id: string;
  label: string;
}

export interface BookingFacilityOption {
  id: string;
  label: string;
}

export function NewBookingForm({
  members,
  programs,
  facilities,
  timezone,
  defaultDate,
  defaultDuration,
  canOverride,
}: {
  members: BookingMemberOption[];
  programs: BookingProgramOption[];
  facilities: BookingFacilityOption[];
  timezone: string;
  defaultDate: string;
  defaultDuration: number;
  canOverride: boolean;
}) {
  const t = useTranslations('NewBooking');
  const ts = useTranslations('Scheduling');
  const [state, formAction] = useActionState(createBookingAction, initialFormActionState);
  const [kind, setKind] = useState<BookingKind>(
    programs.length > 0 ? 'private_lesson' : 'facility_reservation',
  );
  const errors = state.fieldErrors ?? {};
  const err = (key: string) =>
    errors[key] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t('timezoneHelp', { timezone })}
      </p>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="booking-kind">{t('kindLabel')}</Label>
          <Select
            id="booking-kind"
            name="kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as BookingKind)}
          >
            <option value="facility_reservation">{ts('bookingKind.facility_reservation')}</option>
            <option value="private_lesson" disabled={programs.length === 0}>
              {ts('bookingKind.private_lesson')}
            </option>
          </Select>
          {programs.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('noPrivatePrograms')}</p>
          ) : null}
          {err('kind')}
        </div>

        <div className="min-w-0 space-y-2">
          <Label htmlFor="booking-member">{t('memberLabel')}</Label>
          {members.length === 1 ? (
            <input type="hidden" name="memberId" value={members[0]!.id} />
          ) : null}
          <Select
            id="booking-member"
            name="memberId"
            required={members.length !== 1}
            defaultValue={members.length === 1 ? members[0]!.id : ''}
            disabled={members.length === 1}
            aria-invalid={errors.memberId ? true : undefined}
          >
            {members.length !== 1 ? (
              <option value="" disabled>
                {t('memberLabel')}
              </option>
            ) : null}
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.label}
              </option>
            ))}
          </Select>
          {err('memberId')}
        </div>

        {kind === 'private_lesson' ? (
          <div className="min-w-0 space-y-2 md:col-span-2">
            <Label htmlFor="booking-program">{t('programLabel')}</Label>
            <Select
              id="booking-program"
              name="programId"
              required
              defaultValue=""
              aria-invalid={errors.programId ? true : undefined}
            >
              <option value="" disabled>
                {t('programPlaceholder')}
              </option>
              {programs.map((program) => (
                <option key={program.id} value={program.id}>
                  {program.label}
                </option>
              ))}
            </Select>
            {err('programId')}
          </div>
        ) : (
          <div className="min-w-0 space-y-2 md:col-span-2">
            <Label htmlFor="booking-facility">{t('facilityLabel')}</Label>
            {facilities.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noFacilities')}</p>
            ) : (
              <Select
                id="booking-facility"
                name="facilityId"
                required
                defaultValue=""
                aria-invalid={errors.facilityId ? true : undefined}
              >
                <option value="" disabled>
                  {t('facilityPlaceholder')}
                </option>
                {facilities.map((facility) => (
                  <option key={facility.id} value={facility.id}>
                    {facility.label}
                  </option>
                ))}
              </Select>
            )}
            {err('facilityId')}
          </div>
        )}

        <div className="min-w-0 space-y-2">
          <Label htmlFor="booking-date">{t('dateLabel')}</Label>
          <Input
            id="booking-date"
            name="date"
            type="date"
            required
            defaultValue={defaultDate}
            aria-invalid={errors.date || errors.startsAt ? true : undefined}
          />
          {err('date')}
          {err('startsAt')}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="booking-time">{t('startTimeLabel')}</Label>
            <Input
              id="booking-time"
              name="startTime"
              type="time"
              required
              step={300}
              aria-invalid={errors.startTime ? true : undefined}
            />
            {err('startTime')}
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="booking-duration">{t('durationLabel')}</Label>
            <Input
              id="booking-duration"
              name="durationMinutes"
              type="number"
              min={15}
              max={480}
              step={15}
              defaultValue={defaultDuration}
              required
              aria-invalid={errors.durationMinutes ? true : undefined}
            />
            {err('durationMinutes')}
          </div>
        </div>
        <div className="min-w-0 space-y-2 md:col-span-2">
          <Label htmlFor="booking-notes">{t('notesLabel')}</Label>
          <Textarea id="booking-notes" name="notes" rows={2} maxLength={500} />
        </div>
        {canOverride ? (
          <div className="min-w-0 space-y-2 md:col-span-2">
            <Label htmlFor="booking-override">{t('overrideLabel')}</Label>
            <Textarea
              id="booking-override"
              name="overrideReason"
              rows={2}
              maxLength={300}
              aria-describedby="booking-override-help"
            />
            <p id="booking-override-help" className="text-xs leading-relaxed text-muted-foreground">
              {t('overrideHelp')}
            </p>
          </div>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">{t('priceHint')}</p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingChildren={t('submitting')}>
          <CalendarPlus className="size-4" aria-hidden="true" />
          {t('submit')}
        </SubmitButton>
        <Link href="/calendar" className={buttonVariants({ variant: 'outline' })}>
          {t('backToCalendar')}
        </Link>
      </div>
    </form>
  );
}
