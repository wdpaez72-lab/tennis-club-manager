import { getTranslations } from 'next-intl/server';
import { Compass } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

export default async function NotFound() {
  const t = await getTranslations('Errors');
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md space-y-4 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-secondary text-primary">
          <Compass className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('notFoundTitle')}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('notFoundDescription')}</p>
        <div className="pt-2">
          <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
            {t('backToDashboard')}
          </Link>
        </div>
      </div>
    </main>
  );
}
