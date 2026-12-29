'use client';

import { useActionState, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BellRing, CircleCheck, Clock } from 'lucide-react';
import { acceptWaitlistOfferAction, leaveWaitlistAction } from '@/modules/scheduling/actions';
import { initialFormActionState } from '@/lib/action-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SubmitButton } from '@/components/ui/submit-button';

export interface OfferBannerItem {
  entryId: string;
  programId: string;
  programName: string;
  memberName: string;
  expiresAtIso: string;
  expiresLabel: string;
}

function remainingLabel(expiresAtIso: string): string {
  const diff = Math.max(0, new Date(expiresAtIso).getTime() - Date.now());
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  const seconds = Math.floor((diff % 60_000) / 1000);
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

function AcceptForm({ entryId, programId }: { entryId: string; programId: string }) {
  const t = useTranslations('Waitlist');
  const [state, formAction] = useActionState(acceptWaitlistOfferAction, initialFormActionState);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="programId" value={programId} />
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' && state.message ? (
        <Alert variant="success" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <SubmitButton size="sm" pendingChildren={t('accepting')}>
        {t('accept')}
      </SubmitButton>
    </form>
  );
}

function DeclineForm({ entryId, programId }: { entryId: string; programId: string }) {
  const t = useTranslations('Waitlist');
  const [state, formAction] = useActionState(leaveWaitlistAction, initialFormActionState);
  return (
    <form action={formAction}>
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="programId" value={programId} />
      <SubmitButton variant="outline" size="sm" pendingChildren={t('declining')}>
        {t('decline')}
      </SubmitButton>
      {state.status === 'error' && state.message ? (
        <Alert variant="destructive" className="mt-2">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}

function OfferCard({ offer }: { offer: OfferBannerItem }) {
  const t = useTranslations('Waitlist');
  const [remaining, setRemaining] = useState<string | null>(null);
  useEffect(() => {
    const update = () => setRemaining(remainingLabel(offer.expiresAtIso));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [offer.expiresAtIso]);

  return (
    <li className="min-w-0 space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
      <div className="flex min-w-0 items-start gap-2.5">
        <BellRing className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-semibold break-words">{t('title')}</p>
          <p className="text-sm leading-relaxed break-words text-foreground">
            {t('offerText', { member: offer.memberName, program: offer.programName })}
          </p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('expiresAt', { date: offer.expiresLabel })}</span>
            {remaining ? (
              <span className="font-medium text-primary">
                · {t('remaining', { time: remaining })}
              </span>
            ) : null}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <AcceptForm entryId={offer.entryId} programId={offer.programId} />
        <DeclineForm entryId={offer.entryId} programId={offer.programId} />
      </div>
    </li>
  );
}

/** Banner listing active waitlist offers for the member's scope with a countdown and actions. */
export function WaitlistOfferBanner({ offers }: { offers: OfferBannerItem[] }) {
  if (offers.length === 0) return null;
  return (
    <ul className="space-y-3">
      {offers.map((offer) => (
        <OfferCard key={offer.entryId} offer={offer} />
      ))}
    </ul>
  );
}
