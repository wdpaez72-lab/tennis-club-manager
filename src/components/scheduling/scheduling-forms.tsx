'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarX2, CircleCheck, UserPlus } from 'lucide-react';
import {
  cancelBookingAction,
  cancelEnrollmentAction,
  enrollAction,
  joinWaitlistAction,
  leaveWaitlistAction,
} from '@/modules/scheduling/actions';
import { initialFormActionState, type FormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { Textarea } from '@/components/ui/textarea';

export interface MemberOption {
  id: string;
  label: string;
}

function AlertBlock({ state }: { state: FormActionState }) {
  if (state.status === 'idle' || !state.message) return null;
  if (state.status === 'success') {
    return (
      <Alert variant="success" role="status">
        <CircleCheck className="size-4" aria-hidden="true" />
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertDescription>{state.message}</AlertDescription>
    </Alert>
  );
}

function MemberPicker({
  id,
  members,
  label,
  disabled,
}: {
  id: string;
  members: MemberOption[];
  label: string;
  disabled?: boolean;
}) {
  if (members.length === 1) {
    return <input type="hidden" name="memberId" value={members[0]!.id} />;
  }
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name="memberId" required defaultValue="" disabled={disabled}>
        <option value="" disabled>
          {label}
        </option>
        {members.map((member) => (
          <option key={member.id} value={member.id}>
            {member.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Member-facing class enrollment (self + linked juniors). */
export function ClassEnrollForm({
  programId,
  members,
}: {
  programId: string;
  members: MemberOption[];
}) {
  const t = useTranslations('Classes.detail');
  const [state, formAction] = useActionState(enrollAction, initialFormActionState);
  if (members.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noMembers')}</p>;
  }
  const success = state.status === 'success';
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="programId" value={programId} />
      <AlertBlock state={state} />
      {!success ? (
        <>
          <MemberPicker id="class-enroll-member" members={members} label={t('enrollAs')} />
          <div>
            <SubmitButton pendingChildren={t('enrolling')}>
              <UserPlus className="size-4" aria-hidden="true" />
              {t('enrollSubmit')}
            </SubmitButton>
          </div>
        </>
      ) : null}
    </form>
  );
}

/** Member-facing waitlist join when the program is full. */
export function JoinWaitlistForm({
  programId,
  members,
}: {
  programId: string;
  members: MemberOption[];
}) {
  const t = useTranslations('Classes.detail');
  const [state, formAction] = useActionState(joinWaitlistAction, initialFormActionState);
  const success = state.status === 'success';
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="programId" value={programId} />
      <AlertBlock state={state} />
      {!success ? (
        <>
          <MemberPicker id="class-waitlist-member" members={members} label={t('enrollAs')} />
          <div>
            <SubmitButton variant="outline" pendingChildren={t('joiningWaitlist')}>
              {t('joinWaitlist')}
            </SubmitButton>
          </div>
        </>
      ) : null}
    </form>
  );
}

/** Staff enrollment form on the program detail page (optionally overriding policies with a reason). */
export function ProgramEnrollForm({
  programId,
  members,
  canOverride,
}: {
  programId: string;
  members: MemberOption[];
  canOverride: boolean;
}) {
  const t = useTranslations('ProgramDetail');
  const [state, formAction] = useActionState(enrollAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="programId" value={programId} />
      <AlertBlock state={state} />
      <div className="min-w-0 space-y-2">
        <Label htmlFor="program-enroll-member">{t('memberLabel')}</Label>
        <Select
          id="program-enroll-member"
          name="memberId"
          required
          defaultValue=""
          aria-invalid={errors.memberId ? true : undefined}
        >
          <option value="" disabled>
            {t('memberPlaceholder')}
          </option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.label}
            </option>
          ))}
        </Select>
        {errors.memberId ? (
          <p className="text-sm text-destructive" role="alert">
            {errors.memberId}
          </p>
        ) : null}
      </div>
      {canOverride ? (
        <div className="min-w-0 space-y-2">
          <Label htmlFor="program-enroll-override">{t('overrideReason')}</Label>
          <Textarea
            id="program-enroll-override"
            name="overrideReason"
            rows={2}
            maxLength={300}
            aria-describedby="program-enroll-override-help"
          />
          <p
            id="program-enroll-override-help"
            className="text-xs leading-relaxed text-muted-foreground"
          >
            {t('overrideHelp')}
          </p>
        </div>
      ) : null}
      <SubmitButton pendingChildren={t('enrolling')}>
        <UserPlus className="size-4" aria-hidden="true" />
        {t('enrollSubmit')}
      </SubmitButton>
    </form>
  );
}

/** Collapsible enrollment cancellation with optional reason (member or staff). */
export function CancelEnrollmentPanel({
  enrollmentId,
  programId,
  labels,
}: {
  enrollmentId: string;
  programId: string;
  labels: { cancel: string; cancelling: string; reason: string };
}) {
  const [state, formAction] = useActionState(cancelEnrollmentAction, initialFormActionState);
  if (state.status === 'success') return <AlertBlock state={state} />;
  return (
    <details className="min-w-0 rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium select-none">{labels.cancel}</summary>
      <form action={formAction} className="space-y-3 pt-3">
        <input type="hidden" name="enrollmentId" value={enrollmentId} />
        <input type="hidden" name="programId" value={programId} />
        <AlertBlock state={state} />
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`cancel-enrollment-${enrollmentId}`}>{labels.reason}</Label>
          <Input id={`cancel-enrollment-${enrollmentId}`} name="reason" maxLength={300} />
        </div>
        <SubmitButton variant="outline" size="sm" pendingChildren={labels.cancelling}>
          {labels.cancel}
        </SubmitButton>
      </form>
    </details>
  );
}

/** Small button to leave the waitlist or decline an offer. */
export function LeaveWaitlistButton({
  entryId,
  programId,
  label,
  pendingLabel,
}: {
  entryId: string;
  programId: string;
  label: string;
  pendingLabel: string;
}) {
  const [state, formAction] = useActionState(leaveWaitlistAction, initialFormActionState);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="programId" value={programId} />
      <SubmitButton variant="ghost" size="sm" pendingChildren={pendingLabel}>
        {label}
      </SubmitButton>
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}

/** Collapsible booking cancellation with late-cancellation warning, optional reason (and override for staff). */
export function CancelBookingPanel({
  bookingId,
  memberId,
  canOverride,
  cancellationHours,
}: {
  bookingId: string;
  memberId?: string;
  canOverride?: boolean;
  cancellationHours: number;
}) {
  const t = useTranslations('CalendarPage');
  const [state, formAction] = useActionState(cancelBookingAction, initialFormActionState);
  if (state.status === 'success') return <AlertBlock state={state} />;
  return (
    <details className="min-w-0 rounded-lg border border-border bg-card p-3">
      <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-medium select-none">
        <CalendarX2 className="size-4" aria-hidden="true" />
        {t('cancelBooking')}
      </summary>
      <form action={formAction} className="space-y-3 pt-3">
        <input type="hidden" name="bookingId" value={bookingId} />
        {memberId ? <input type="hidden" name="memberId" value={memberId} /> : null}
        <AlertBlock state={state} />
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t('cancelBookingWarning', { hours: cancellationHours })}
        </p>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`cancel-booking-reason-${bookingId}`}>{t('cancelBookingReason')}</Label>
          <Input id={`cancel-booking-reason-${bookingId}`} name="reason" maxLength={300} />
        </div>
        {canOverride ? (
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`cancel-booking-override-${bookingId}`}>
              {t('cancelOverrideReason')}
            </Label>
            <Input
              id={`cancel-booking-override-${bookingId}`}
              name="overrideReason"
              maxLength={300}
            />
          </div>
        ) : null}
        <SubmitButton variant="outline" size="sm" pendingChildren={t('cancelling')}>
          {t('confirmCancel')}
        </SubmitButton>
      </form>
    </details>
  );
}
