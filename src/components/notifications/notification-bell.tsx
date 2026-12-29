'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { Link } from '@/i18n/navigation';

const POLL_INTERVAL_MS = 30_000;

/**
 * In-app notification bell with an unread badge. The initial count comes from
 * the server layout; the component polls `/api/v1/notifications/unread-count`
 * periodically and whenever the tab regains focus/visibility. When the server
 * prop changes (after a server action revalidates the layout), the new value
 * wins over any polled count.
 */
export function NotificationBell({ initialUnreadCount }: { initialUnreadCount: number }) {
  const t = useTranslations('Notifications');
  const [trackedInitial, setTrackedInitial] = useState(initialUnreadCount);
  const [unread, setUnread] = useState(initialUnreadCount);

  if (trackedInitial !== initialUnreadCount) {
    setTrackedInitial(initialUnreadCount);
    setUnread(initialUnreadCount);
  }

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/v1/notifications/unread-count', {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) return;
      const body = (await response.json()) as { data?: { unreadCount?: number } };
      if (typeof body.data?.unreadCount === 'number') setUnread(body.data.unreadCount);
    } catch {
      // Offline or transient error: keep the last known count.
    }
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);
    const onFocus = () => {
      void refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  return (
    <Link
      href="/notifications"
      aria-label={t('bellAria', { count: unread })}
      className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      <Bell className="size-5" aria-hidden="true" />
      {unread > 0 ? (
        <span
          data-testid="notification-badge"
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground"
          aria-hidden="true"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </Link>
  );
}
