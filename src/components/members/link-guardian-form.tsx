'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Link2, LoaderCircle } from 'lucide-react';
import { linkGuardianAction } from '@/modules/members/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export interface GuardianCandidate {
  memberId: string;
  userId: string;
  fullName: string;
  email: string;
}

/**
 * Link an existing adult club member account as guardian of a junior. New
 * guardians without an account are invited by email from the other form.
 */
export function LinkGuardianForm({
  memberId,
  candidates,
}: {
  memberId: string;
  candidates: GuardianCandidate[];
}) {
  const t = useTranslations('Guardians');
  const [state, formAction, isPending] = useActionState(linkGuardianAction, initialFormActionState);
  const errors = state.fieldErrors ?? {};

  if (candidates.length === 0) {
    return <p className="text-sm leading-relaxed text-muted-foreground">{t('noCandidates')}</p>;
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="memberId" value={memberId} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="guardian-user">{t('candidateLabel')}</Label>
          <Select
            id="guardian-user"
            name="guardianUserId"
            defaultValue=""
            required
            aria-invalid={errors.guardianUserId ? true : undefined}
            aria-describedby={errors.guardianUserId ? 'guardian-user-error' : undefined}
          >
            <option value="" disabled>
              {t('candidatePlaceholder')}
            </option>
            {candidates.map((candidate) => (
              <option key={candidate.userId} value={candidate.userId}>
                {candidate.fullName} · {candidate.email}
              </option>
            ))}
          </Select>
          {errors.guardianUserId ? (
            <p id="guardian-user-error" className="text-sm text-destructive" role="alert">
              {errors.guardianUserId}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="guardian-relationship">{t('relationshipLabel')}</Label>
          <Input
            id="guardian-relationship"
            name="relationship"
            type="text"
            placeholder={t('relationshipPlaceholder')}
            required
            aria-invalid={errors.relationship ? true : undefined}
            aria-describedby={errors.relationship ? 'guardian-relationship-error' : undefined}
          />
          {errors.relationship ? (
            <p id="guardian-relationship-error" className="text-sm text-destructive" role="alert">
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
      {state.status === 'success' ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{t('linked')}</AlertDescription>
        </Alert>
      ) : null}

      <Button type="submit" disabled={isPending}>
        {isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Link2 className="size-4" aria-hidden="true" />
        )}
        {isPending ? t('linking') : t('linkExistingSubmit')}
      </Button>
    </form>
  );
}
