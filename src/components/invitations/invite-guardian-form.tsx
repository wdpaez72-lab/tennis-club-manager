'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, MailPlus } from 'lucide-react';
import { createGuardianInviteAction } from '@/modules/invitations/actions';
import { initialFormActionState } from '@/lib/action-state';
import { InviteLink } from '@/components/invitations/invite-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Invite a guardian by email for a junior member. The server creates (or
 * refreshes) the pending guardian link and returns the single-use invite URL.
 */
export function InviteGuardianForm({ memberId }: { memberId: string }) {
  const t = useTranslations('Invitations');
  const tg = useTranslations('Guardians');
  const [state, formAction, isPending] = useActionState(
    createGuardianInviteAction,
    initialFormActionState,
  );
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="memberId" value={memberId} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="guardian-invite-email">{t('guardianEmailLabel')}</Label>
          <Input
            id="guardian-invite-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder={t('emailPlaceholder')}
            required
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'guardian-invite-email-error' : undefined}
          />
          {errors.email ? (
            <p id="guardian-invite-email-error" className="text-sm text-destructive" role="alert">
              {errors.email}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="guardian-invite-relationship">{tg('relationshipLabel')}</Label>
          <Input
            id="guardian-invite-relationship"
            name="relationship"
            type="text"
            placeholder={tg('relationshipPlaceholder')}
            required
            aria-invalid={errors.relationship ? true : undefined}
            aria-describedby={
              errors.relationship ? 'guardian-invite-relationship-error' : undefined
            }
          />
          {errors.relationship ? (
            <p
              id="guardian-invite-relationship-error"
              className="text-sm text-destructive"
              role="alert"
            >
              {errors.relationship}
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
        {isPending ? t('sending') : t('inviteGuardian')}
      </Button>
    </form>
  );
}
