'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Send } from 'lucide-react';
import { initialFormActionState } from '@/lib/action-state';
import { sendDraftAnnouncementAction } from '@/modules/notifications/actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';

/** Two-step send control for a draft announcement in the history list. */
export function SendDraftButton({
  announcementId,
  recipientCount,
}: {
  announcementId: string;
  recipientCount: number;
}) {
  const t = useTranslations('Announcements');
  const [state, formAction] = useActionState(sendDraftAnnouncementAction, initialFormActionState);
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Button type="button" size="sm" className="w-fit" onClick={() => setConfirming(true)}>
          <Send className="size-4" aria-hidden="true" />
          {t('sendDraft')}
        </Button>
        {state.status === 'error' && state.message ? (
          <p className="text-xs text-destructive" role="alert">
            {state.message}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form action={formAction} className="min-w-0 space-y-2">
      <input type="hidden" name="announcementId" value={announcementId} />
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {t('sendDraftConfirm')}{' '}
        <span className="font-medium text-foreground">
          {t('recipients', { count: recipientCount })}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="sm" pendingChildren={t('sending')}>
          <Send className="size-4" aria-hidden="true" />
          {t('confirmSend')}
        </SubmitButton>
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
