import { getTranslations } from 'next-intl/server';
import { ShieldCheck } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

/** Shared in-page fallback when a role lacks permission for a section. */
export async function ForbiddenCard() {
  const t = await getTranslations('Errors');
  return (
    <div className="mx-auto max-w-lg space-y-4 py-10 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
        <ShieldCheck className="size-6" aria-hidden="true" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{t('forbiddenTitle')}</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{t('forbiddenDescription')}</p>
      <div className="pt-2">
        <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
          {t('backToDashboard')}
        </Link>
      </div>
    </div>
  );
}
