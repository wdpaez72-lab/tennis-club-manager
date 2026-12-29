import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { CircleCheck } from 'lucide-react';
import { redirect } from '@/i18n/navigation';
import { getCurrentSession } from '@/modules/auth/session';
import { getOrganizationBrandSafe } from '@/modules/organizations/branding';
import { LoginForm } from '@/components/auth/login-form';
import { TennisBallMark } from '@/components/brand/tennis-ball-mark';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Auth');
  return { title: t('metaTitle') };
}

export default async function LoginPage() {
  const session = await getCurrentSession();
  const locale = await getLocale();
  if (session) {
    redirect({ href: '/dashboard', locale });
  }

  const [t, metaT, brand] = await Promise.all([
    getTranslations('Auth'),
    getTranslations('Metadata'),
    getOrganizationBrandSafe(),
  ]);
  const appName = brand?.name ?? metaT('fallbackName');
  const features = [t('featureMembers'), t('featureScheduling'), t('featureFinance')];

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel (desktop) */}
      <section className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex xl:p-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-sidebar-primary/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-20 size-96 rounded-full bg-sidebar-primary/10 blur-3xl"
        />
        <div className="relative flex items-center gap-3">
          <TennisBallMark className="size-11" />
          <span className="text-lg font-semibold tracking-tight">{appName}</span>
        </div>
        <div className="relative max-w-lg space-y-6">
          <p className="text-4xl leading-tight font-semibold tracking-tight text-balance xl:text-5xl">
            {t('brandHeadline')}
          </p>
          <p className="text-base leading-relaxed text-sidebar-foreground/80">
            {t('brandDescription')}
          </p>
          <ul className="space-y-3 pt-2">
            {features.map((feature) => (
              <li
                key={feature}
                className="flex items-center gap-3 text-sm text-sidebar-foreground/90"
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sidebar-primary/20 text-sidebar-primary">
                  <CircleCheck className="size-4" aria-hidden="true" />
                </span>
                {feature}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-sidebar-foreground/60">{t('brandFooter')}</p>
      </section>

      {/* Login form */}
      <section className="flex min-h-dvh flex-col justify-center bg-background px-4 py-8 sm:px-8">
        <div className="mx-auto w-full max-w-sm space-y-8">
          <div className="flex items-center gap-3 lg:hidden">
            <TennisBallMark className="size-10 shrink-0" />
            <span className="truncate text-lg font-semibold tracking-tight text-foreground">
              {appName}
            </span>
          </div>
          <Card className="gap-5 border-border/80 py-7 shadow-xl shadow-primary/5">
            <CardHeader>
              <h1 className="text-2xl leading-snug font-semibold tracking-tight">
                {t('loginTitle')}
              </h1>
              <CardDescription>{t('loginSubtitle')}</CardDescription>
            </CardHeader>
            <CardContent>
              <LoginForm />
            </CardContent>
          </Card>
        </div>
      </section>
    </main>
  );
}
