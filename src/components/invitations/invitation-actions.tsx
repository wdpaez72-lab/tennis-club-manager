'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, RefreshCw, Ban } from 'lucide-react';
import { resendInvitationAction, revokeInvitationAction } from '@/modules/invitations/actions';
import { initialFormActionState } from '@/lib/action-state';
import type { InvitationStatus } from '@/modules/invitations/validation';
import { InviteLink } from '@/components/invitations/invite-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/** Reissue the link of a pending or expired invitation (old link stops working). */
export function ResendInvitationForm({ invitationId }: { invitationId: string }) {
  const t = useTranslations('Invitations');
  const [state, formAction, isPending] = useActionState(
    resendInvitationAction,
    initialFormActionState,
  );

  return (
    <div className="space-y-2">
      <form action={formAction}>
        <input type="hidden" name="invitationId" value={invitationId} />
        <Button type="submit" variant="outline" size="sm" disabled={isPending}>
          {isPending ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden="true" />
          )}
          {isPending ? t('resending') : t('resend')}
        </Button>
      </form>
      {state.status === 'error' && state.message ? (
        <p className="text-sm text-destructive" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.status === 'success' && state.inviteUrl ? (
        <Alert variant="success" role="status" className="mt-2">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription className="w-full space-y-2">
            <span>{t('resent')}</span>
            <InviteLink url={state.inviteUrl} />
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

/** Revoke a pending or expired invitation (accepted invitations cannot be revoked). */
export function RevokeInvitationForm({ invitationId }: { invitationId: string }) {
  const t = useTranslations('Invitations');
  const [state, formAction, isPending] = useActionState(
    revokeInvitationAction,
    initialFormActionState,
  );

  if (state.status === 'success') {
    return (
      <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground" role="status">
        <CircleCheck className="size-4 text-success" aria-hidden="true" />
        {t('revoked')}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <form action={formAction}>
        <input type="hidden" name="invitationId" value={invitationId} />
        <Button type="submit" variant="ghost" size="sm" disabled={isPending}>
          {isPending ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Ban className="size-3.5" aria-hidden="true" />
          )}
          {isPending ? t('revoking') : t('revoke')}
        </Button>
      </form>
      {state.status === 'error' && state.message ? (
        <p className="text-sm text-destructive" role="alert">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/** Convenience switch used by the invitations list. */
export function InvitationActions({
  invitationId,
  status,
}: {
  invitationId: string;
  status: InvitationStatus;
}) {
  if (status !== 'pending' && status !== 'expired') return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <ResendInvitationForm invitationId={invitationId} />
        <RevokeInvitationForm invitationId={invitationId} />
      </div>
    </div>
  );
}
