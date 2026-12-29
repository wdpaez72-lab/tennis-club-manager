'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Save } from 'lucide-react';
import { initialFormActionState } from '@/lib/action-state';
import { updateNotificationPreferencesAction } from '@/modules/notifications/actions';
import { isEssentialCategory, type PreferenceEntry } from '@/modules/notifications/preferences';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from '@/modules/notifications/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';

/**
 * Member/staff preference matrix: one row per category and one checkbox per
 * channel. Essential categories keep in-app/email locked on (hidden inputs
 * submit them as enabled) and only allow opting into WhatsApp/SMS.
 */
export function NotificationPreferencesForm({ preferences }: { preferences: PreferenceEntry[] }) {
  const t = useTranslations('Notifications');
  const [state, formAction] = useActionState(
    updateNotificationPreferencesAction,
    initialFormActionState,
  );
  const lookup = new Map(preferences.map((entry) => [`${entry.category}:${entry.channel}`, entry]));

  return (
    <form action={formAction} noValidate className="min-w-0 space-y-5">
      {state.status === 'success' && state.message ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-base">{t('preferences.matrixTitle')}</CardTitle>
          <CardDescription className="space-y-1">
            <span className="block">{t('preferences.essentialHint')}</span>
            <span className="block">{t('preferences.optInHint')}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {NOTIFICATION_CATEGORIES.map((category) => (
            <fieldset key={category} className="min-w-0 space-y-3">
              <legend className="text-sm font-semibold">{t(`categories.${category}`)}</legend>
              {!isEssentialCategory(category) ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t('preferences.announcementHint')}
                </p>
              ) : null}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {NOTIFICATION_CHANNELS.map((channel) => {
                  const entry = lookup.get(`${category}:${channel}`);
                  const editable = entry?.editable ?? false;
                  const enabled = entry?.enabled ?? false;
                  const inputId = `pref-${category}-${channel}`;
                  return (
                    <div
                      key={channel}
                      className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-3"
                    >
                      {editable ? (
                        <input
                          id={inputId}
                          type="checkbox"
                          name={`pref:${category}:${channel}`}
                          defaultChecked={enabled}
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                        />
                      ) : (
                        <>
                          <input type="hidden" name={`pref:${category}:${channel}`} value="on" />
                          <input
                            id={inputId}
                            type="checkbox"
                            checked
                            readOnly
                            disabled
                            className="mt-0.5 size-4 shrink-0 accent-primary opacity-60"
                          />
                        </>
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <Label htmlFor={inputId} className="font-medium">
                          {t(`channels.${channel}`)}
                        </Label>
                        {!editable ? (
                          <p className="text-xs text-muted-foreground">
                            {t('preferences.essentialLocked')}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </CardContent>
        <CardFooter>
          <SubmitButton pendingChildren={t('preferences.saving')}>
            <Save className="size-4" aria-hidden="true" />
            {t('preferences.save')}
          </SubmitButton>
        </CardFooter>
      </Card>
    </form>
  );
}
