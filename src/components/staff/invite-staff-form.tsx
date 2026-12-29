'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, MailPlus } from 'lucide-react';
import { createStaffInviteAction } from '@/modules/invitations/actions';
import { initialFormActionState } from '@/lib/action-state';
import { InviteLink } from '@/components/invitations/invite-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export interface StaffRoleOption {
  value: string;
  label: string;
}

/** Invite a new staff member by email with an intended role. */
export function InviteStaffForm({ roleOptions }: { roleOptions: StaffRoleOption[] }) {
  const t = useTranslations('Staff');
  const ti = useTranslations('Invitations');
  const [state, formAction, isPending] = useActionState(
    createStaffInviteAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="staff-invite-email">{t('inviteEmailLabel')}</Label>
          <Input
            id="staff-invite-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('inviteEmailPlaceholder')}
            required
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'staff-invite-email-error' : undefined}
          />
          {errors.email ? (
            <p id="staff-invite-email-error" className="text-sm text-destructive" role="alert">
              {errors.email}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="staff-invite-role">{t('inviteRoleLabel')}</Label>
          <Select
            id="staff-invite-role"
            name="roleKey"
            defaultValue=""
            required
            aria-invalid={errors.roleKey ? true : undefined}
            aria-describedby={errors.roleKey ? 'staff-invite-role-error' : undefined}
          >
            <option value="" disabled>
              {t('inviteRolePlaceholder')}
            </option>
            {roleOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          {errors.roleKey ? (
            <p id="staff-invite-role-error" className="text-sm text-destructive" role="alert">
              {errors.roleKey}
            </p>
          ) : null}
        </div>
      </div>

      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' && state.inviteUrl ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription className="w-full space-y-3">
            <span>{ti('created')}</span>
            <InviteLink url={state.inviteUrl} />
          </AlertDescription>
        </Alert>
      ) : null}

      <Button type="submit" disabled={isPending}>
        {isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <MailPlus className="size-4" aria-hidden="true" />
        )}
        {isPending ? t('inviting') : t('inviteSubmit')}
      </Button>
    </form>
  );
}
