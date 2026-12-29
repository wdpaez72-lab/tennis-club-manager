'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, MailPlus } from 'lucide-react';
import { createMemberInviteAction } from '@/modules/invitations/actions';
import { initialFormActionState } from '@/lib/action-state';
import { InviteLink } from '@/components/invitations/invite-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Invite an adult member profile (without an account) to set a password. */
export function InviteMemberForm({
  memberId,
  memberEmail,
}: {
  memberId: string;
  memberEmail: string | null;
}) {
  const t = useTranslations('Invitations');
  const [state, formAction, isPending] = useActionState(
    createMemberInviteAction,
    initialFormActionState,
  );
  const emailError = state.fieldErrors?.email;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="memberId" value={memberId} />

      {memberEmail ? (
        <p className="text-sm text-muted-foreground">{t('willSendTo', { email: memberEmail })}</p>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="member-invite-email">{t('emailLabel')}</Label>
          <Input
            id="member-invite-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder={t('emailPlaceholder')}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? 'member-invite-email-error' : undefined}
          />
          {emailError ? (
            <p id="member-invite-email-error" className="text-sm text-destructive" role="alert">
              {emailError}
            </p>
          ) : null}
        </div>
      )}

      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' && state.inviteUrl ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription className="w-full space-y-3">
            <span>{t('created')}</span>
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
        {isPending ? t('sending') : t('inviteMember')}
      </Button>
    </form>
  );
}
