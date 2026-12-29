'use client';

import { useTranslations } from 'next-intl';
import { Check, CheckCheck } from 'lucide-react';
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from '@/modules/notifications/actions';
import { SubmitButton } from '@/components/ui/submit-button';

/** Inbox-row button: marks one notification as read. */
export function MarkNotificationReadButton({ notificationId }: { notificationId: string }) {
  const t = useTranslations('Notifications');
  return (
    <form action={markNotificationReadAction}>
      <input type="hidden" name="notificationId" value={notificationId} />
      <SubmitButton variant="outline" size="sm" pendingChildren={t('markRead')}>
        <Check className="size-4" aria-hidden="true" />
        {t('markRead')}
      </SubmitButton>
    </form>
  );
}

/** Inbox header button: marks every unread notification of the caller as read. */
export function MarkAllNotificationsReadButton() {
  const t = useTranslations('Notifications');
  return (
    <form action={markAllNotificationsReadAction}>
      <SubmitButton variant="outline" size="sm" pendingChildren={t('markAllRead')}>
        <CheckCheck className="size-4" aria-hidden="true" />
        {t('markAllRead')}
      </SubmitButton>
    </form>
  );
}
