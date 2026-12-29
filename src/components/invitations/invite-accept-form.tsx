'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Eye, EyeOff, LoaderCircle, UserPlus } from 'lucide-react';
import { acceptInvitationAction } from '@/modules/invitations/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Set-password form shown on the public invitation page. */
export function InviteAcceptForm({ token }: { token: string }) {
  const t = useTranslations('InviteAccept');
  const [state, formAction, isPending] = useActionState(
    acceptInvitationAction,
    initialFormActionState,
  );
  const [showPassword, setShowPassword] = useState(false);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="token" value={token} />

      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="invite-name">{t('nameLabel')}</Label>
        <Input
          id="invite-name"
          name="name"
          type="text"
          autoComplete="name"
          placeholder={t('namePlaceholder')}
          required
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? 'invite-name-error' : undefined}
        />
        {errors.name ? (
          <p id="invite-name-error" className="text-sm text-destructive" role="alert">
            {errors.name}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="invite-password">{t('passwordLabel')}</Label>
        <div className="relative">
          <Input
            id="invite-password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={t('passwordPlaceholder')}
            required
            minLength={8}
            className="pr-11"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? 'invite-password-error' : 'invite-password-help'}
          />
          <button
            type="button"
            onClick={() => setShowPassword((visible) => !visible)}
            aria-label={showPassword ? t('hidePassword') : t('showPassword')}
            aria-pressed={showPassword}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            {showPassword ? (
              <EyeOff className="size-4" aria-hidden="true" />
            ) : (
              <Eye className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {errors.password ? (
          <p id="invite-password-error" className="text-sm text-destructive" role="alert">
            {errors.password}
          </p>
        ) : (
          <p id="invite-password-help" className="text-xs text-muted-foreground">
            {t('passwordHelp')}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="invite-confirm-password">{t('confirmPasswordLabel')}</Label>
        <Input
          id="invite-confirm-password"
          name="confirmPassword"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder={t('confirmPasswordPlaceholder')}
          required
          aria-invalid={errors.confirmPassword ? true : undefined}
          aria-describedby={errors.confirmPassword ? 'invite-confirm-password-error' : undefined}
        />
        {errors.confirmPassword ? (
          <p id="invite-confirm-password-error" className="text-sm text-destructive" role="alert">
            {errors.confirmPassword}
          </p>
        ) : null}
      </div>

      <Button type="submit" size="lg" className="w-full" disabled={isPending}>
        {isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <UserPlus className="size-4" aria-hidden="true" />
        )}
        {isPending ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
