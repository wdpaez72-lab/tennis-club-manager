'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ban, CircleCheck } from 'lucide-react';
import { createStaffBlockAction } from '@/modules/scheduling/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export function StaffBlockForm({
  facilities,
  coaches,
  defaultDate,
}: {
  facilities: Array<{ id: string; label: string }>;
  coaches: Array<{ id: string; label: string }>;
  defaultDate: string;
}) {
  const t = useTranslations('CalendarPage');
  const [resourceType, setResourceType] = useState<'facility' | 'coach'>('facility');
  const [state, formAction] = useActionState(createStaffBlockAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};
  const options = resourceType === 'facility' ? facilities : coaches;
  const err = (key: string) =>
    errors[key] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <form action={formAction} className="space-y-4" noValidate>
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
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noFacilitiesForBlock')}</p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="block-resource-type">{t('blockResourceType')}</Label>
          <Select
            id="block-resource-type"
            name="resourceType"
            value={resourceType}
            onChange={(event) => setResourceType(event.target.value as 'facility' | 'coach')}
          >
            <option value="facility">{t('blockResourceFacility')}</option>
            <option value="coach">{t('blockResourceCoach')}</option>
          </Select>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="block-resource">{t('blockResource')}</Label>
          <Select
            id="block-resource"
            name="resourceId"
            required
            defaultValue=""
            aria-invalid={errors.resourceId ? true : undefined}
          >
            <option value="" disabled>
              {t('blockResourcePlaceholder')}
            </option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
          {err('resourceId')}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="block-date">{t('blockDate')}</Label>
          <Input
            id="block-date"
            name="date"
            type="date"
            required
            defaultValue={defaultDate}
            aria-invalid={errors.date ? true : undefined}
          />
          {err('date')}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="block-start">{t('blockStart')}</Label>
            <Input
              id="block-start"
              name="startTime"
              type="time"
              required
              aria-invalid={errors.startsAt ? true : undefined}
            />
            {err('startsAt')}
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="block-end">{t('blockEnd')}</Label>
            <Input
              id="block-end"
              name="endTime"
              type="time"
              required
              aria-invalid={errors.endsAt ? true : undefined}
            />
            {err('endsAt')}
          </div>
        </div>
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="block-reason">{t('blockReason')}</Label>
          <Textarea
            id="block-reason"
            name="reason"
            rows={2}
            required
            maxLength={300}
            placeholder={t('blockReasonPlaceholder')}
            aria-invalid={errors.reason ? true : undefined}
          />
          {err('reason')}
        </div>
      </div>
      <SubmitButton variant="outline" pendingChildren={t('blocking')}>
        <Ban className="size-4" aria-hidden="true" />
        {t('blockSubmit')}
      </SubmitButton>
    </form>
  );
}
