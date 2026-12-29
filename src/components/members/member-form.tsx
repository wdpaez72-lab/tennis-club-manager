'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, Save } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { createMemberAction, updateMemberAction } from '@/modules/members/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { MemberStatus } from '@/modules/members/validation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

export interface MemberFormValues {
  firstName: string;
  lastName: string;
  birthDate: string;
  documentType: string;
  documentNumber: string;
  email: string;
  phone: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  medicalNotes: string;
  notes: string;
  status: MemberStatus;
  joinedAt: string;
}

const EMPTY_VALUES: MemberFormValues = {
  firstName: '',
  lastName: '',
  birthDate: '',
  documentType: '',
  documentNumber: '',
  email: '',
  phone: '',
  address: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  medicalNotes: '',
  notes: '',
  status: 'active',
  joinedAt: '',
};

interface MemberFormProps {
  mode: 'create' | 'edit';
  memberId?: string;
  canViewMedical: boolean;
  defaultValues?: Partial<MemberFormValues>;
  cancelHref: string;
}

function Field({
  id,
  label,
  error,
  optional,
  children,
  className,
}: {
  id: string;
  label: string;
  error?: string;
  optional?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const t = useTranslations('MemberForm');
  return (
    <div className={className ? `space-y-2 ${className}` : 'space-y-2'}>
      <Label htmlFor={id}>
        {label}
        {optional ? (
          <span className="font-normal text-muted-foreground">({t('optional')})</span>
        ) : null}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Responsive member profile form shared by "Nuevo miembro" (create) and
 * "Editar miembro" (update). Medical notes are only rendered for roles with
 * `members:view_medical`; when hidden, the update action never sends them and
 * the service keeps the stored value untouched.
 */
export function MemberForm({
  mode,
  memberId,
  canViewMedical,
  defaultValues,
  cancelHref,
}: MemberFormProps) {
  const t = useTranslations('MemberForm');
  const tc = useTranslations('Common');
  const tf = useTranslations('Members');
  const values: MemberFormValues = { ...EMPTY_VALUES, ...defaultValues };
  const [state, formAction, isPending] = useActionState(
    mode === 'create' ? createMemberAction : updateMemberAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};
  const describedBy = (field: keyof MemberFormValues) =>
    errors[field] ? `member-${field}-error` : undefined;
  const invalid = (field: keyof MemberFormValues) => (errors[field] ? true : undefined);

  return (
    <form action={formAction} className="space-y-6" noValidate>
      {mode === 'edit' ? <input type="hidden" name="memberId" value={memberId ?? ''} /> : null}

      {state.status === 'success' && mode === 'edit' ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('saved')}</span>
            <Link
              href={`/members/${memberId}`}
              className="font-medium underline underline-offset-4"
            >
              {t('backToProfile')}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <p className="text-xs text-muted-foreground">{t('requiredHint')}</p>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold">{t('sectionPersonal')}</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="member-firstName" label={t('firstName')} error={errors.firstName}>
            <Input
              id="member-firstName"
              name="firstName"
              type="text"
              autoComplete="given-name"
              defaultValue={values.firstName}
              required
              aria-invalid={invalid('firstName')}
              aria-describedby={describedBy('firstName')}
            />
          </Field>
          <Field id="member-lastName" label={t('lastName')} error={errors.lastName}>
            <Input
              id="member-lastName"
              name="lastName"
              type="text"
              autoComplete="family-name"
              defaultValue={values.lastName}
              required
              aria-invalid={invalid('lastName')}
              aria-describedby={describedBy('lastName')}
            />
          </Field>
          <Field id="member-birthDate" label={t('birthDate')} error={errors.birthDate}>
            <Input
              id="member-birthDate"
              name="birthDate"
              type="date"
              autoComplete="bday"
              defaultValue={values.birthDate}
              required
              aria-invalid={invalid('birthDate')}
              aria-describedby={describedBy('birthDate')}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">{t('birthDateHelp')}</p>
          </Field>
          <Field id="member-status" label={t('status')} error={errors.status}>
            <Select
              id="member-status"
              name="status"
              defaultValue={values.status}
              aria-invalid={invalid('status')}
              aria-describedby={describedBy('status')}
            >
              <option value="active">{t('statusActive')}</option>
              <option value="inactive">{t('statusInactive')}</option>
            </Select>
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold">{t('sectionContact')}</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="member-documentType"
            label={t('documentType')}
            error={errors.documentType}
            optional
          >
            <Input
              id="member-documentType"
              name="documentType"
              type="text"
              placeholder={t('documentTypePlaceholder')}
              defaultValue={values.documentType}
              aria-invalid={invalid('documentType')}
              aria-describedby={describedBy('documentType')}
            />
          </Field>
          <Field
            id="member-documentNumber"
            label={t('documentNumber')}
            error={errors.documentNumber}
            optional
          >
            <Input
              id="member-documentNumber"
              name="documentNumber"
              type="text"
              autoComplete="off"
              defaultValue={values.documentNumber}
              aria-invalid={invalid('documentNumber')}
              aria-describedby={describedBy('documentNumber')}
            />
          </Field>
          <Field id="member-email" label={t('email')} error={errors.email} optional>
            <Input
              id="member-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={tf('emailPlaceholder')}
              defaultValue={values.email}
              aria-invalid={invalid('email')}
              aria-describedby={describedBy('email')}
            />
          </Field>
          <Field id="member-phone" label={t('phone')} error={errors.phone} optional>
            <Input
              id="member-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={tf('phonePlaceholder')}
              defaultValue={values.phone}
              aria-invalid={invalid('phone')}
              aria-describedby={describedBy('phone')}
            />
          </Field>
          <Field
            id="member-address"
            label={t('address')}
            error={errors.address}
            optional
            className="sm:col-span-2"
          >
            <Input
              id="member-address"
              name="address"
              type="text"
              autoComplete="street-address"
              defaultValue={values.address}
              aria-invalid={invalid('address')}
              aria-describedby={describedBy('address')}
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold">{t('sectionEmergency')}</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="member-emergencyContactName"
            label={t('emergencyContactName')}
            error={errors.emergencyContactName}
            optional
          >
            <Input
              id="member-emergencyContactName"
              name="emergencyContactName"
              type="text"
              autoComplete="off"
              defaultValue={values.emergencyContactName}
              aria-invalid={invalid('emergencyContactName')}
              aria-describedby={describedBy('emergencyContactName')}
            />
          </Field>
          <Field
            id="member-emergencyContactPhone"
            label={t('emergencyContactPhone')}
            error={errors.emergencyContactPhone}
            optional
          >
            <Input
              id="member-emergencyContactPhone"
              name="emergencyContactPhone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              defaultValue={values.emergencyContactPhone}
              aria-invalid={invalid('emergencyContactPhone')}
              aria-describedby={describedBy('emergencyContactPhone')}
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold">{t('sectionNotes')}</legend>
        {canViewMedical ? (
          <Field
            id="member-medicalNotes"
            label={t('medicalNotes')}
            error={errors.medicalNotes}
            optional
          >
            <Textarea
              id="member-medicalNotes"
              name="medicalNotes"
              rows={3}
              defaultValue={values.medicalNotes}
              aria-invalid={invalid('medicalNotes')}
              aria-describedby={
                errors.medicalNotes ? 'member-medicalNotes-error' : 'member-medicalNotes-help'
              }
            />
            <p
              id="member-medicalNotes-help"
              className="text-xs leading-relaxed text-muted-foreground"
            >
              {t('medicalNotesHelp')}
            </p>
          </Field>
        ) : null}
        <Field id="member-notes" label={t('notes')} error={errors.notes} optional>
          <Textarea
            id="member-notes"
            name="notes"
            rows={3}
            defaultValue={values.notes}
            aria-invalid={invalid('notes')}
            aria-describedby={errors.notes ? 'member-notes-error' : 'member-notes-help'}
          />
          <p id="member-notes-help" className="text-xs leading-relaxed text-muted-foreground">
            {t('notesHelp')}
          </p>
        </Field>
        {mode === 'edit' ? (
          <Field id="member-joinedAt" label={t('joinedAt')} error={errors.joinedAt}>
            <Input
              id="member-joinedAt"
              name="joinedAt"
              type="date"
              defaultValue={values.joinedAt}
              aria-invalid={invalid('joinedAt')}
              aria-describedby={describedBy('joinedAt')}
            />
          </Field>
        ) : null}
      </fieldset>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href={cancelHref} className={buttonVariants({ variant: 'outline' })}>
          {tc('cancel')}
        </Link>
        <Button type="submit" disabled={isPending}>
          {isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="size-4" aria-hidden="true" />
          )}
          {isPending
            ? mode === 'create'
              ? t('creating')
              : tc('saving')
            : mode === 'create'
              ? t('submitCreate')
              : tc('save')}
        </Button>
      </div>
    </form>
  );
}
