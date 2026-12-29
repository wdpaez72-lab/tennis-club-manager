'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, LoaderCircle, Plus, UserMinus } from 'lucide-react';
import { assignRoleAction, removeRoleAction } from '@/modules/users/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';

export interface RoleOption {
  value: string;
  label: string;
}

/** One removable role badge with its own server-action state (last-admin errors shown inline). */
export function RoleRemovalForm({
  userId,
  roleKey,
  roleLabel,
}: {
  userId: string;
  roleKey: string;
  roleLabel: string;
}) {
  const t = useTranslations('Staff');
  const [state, formAction, isPending] = useActionState(removeRoleAction, initialFormActionState);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary">{roleLabel}</Badge>
        <form action={formAction}>
          <input type="hidden" name="userId" value={userId} />
          <input type="hidden" name="roleKey" value={roleKey} />
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
            disabled={isPending}
            aria-label={t('removeRoleAria', { role: roleLabel })}
          >
            {isPending ? (
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <UserMinus className="size-3.5" aria-hidden="true" />
            )}
            {t('removeRole')}
          </Button>
        </form>
      </div>
      {state.status === 'error' && state.message ? (
        <p className="text-xs text-destructive" role="alert">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/** Assign one of the roles the user does not hold yet. */
export function RoleAssignForm({ userId, options }: { userId: string; options: RoleOption[] }) {
  const t = useTranslations('Staff');
  const [state, formAction, isPending] = useActionState(assignRoleAction, initialFormActionState);

  if (options.length === 0) return null;

  return (
    <div className="space-y-2">
      <form action={formAction} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input type="hidden" name="userId" value={userId} />
        <Select
          name="roleKey"
          defaultValue=""
          required
          aria-label={t('assignRoleLabel')}
          className="sm:max-w-xs"
        >
          <option value="" disabled>
            {t('assignRolePlaceholder')}
          </option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={isPending}
          className="sm:shrink-0"
        >
          {isPending ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="size-3.5" aria-hidden="true" />
          )}
          {isPending ? t('assigning') : t('assignRole')}
        </Button>
      </form>
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' && state.message ? (
        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <CircleCheck className="size-3.5 text-success" aria-hidden="true" />
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
