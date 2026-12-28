import { getLocale, getTranslations } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { ForbiddenError, UnauthorizedError } from '@/lib/errors';
import { getInitials } from '@/lib/format';
import { requireOrgContext, type OrgContext } from '@/modules/organizations/context';
import { logoutAction } from '@/modules/auth/actions';
import { AppShell, type ShellNavItem } from '@/components/layout/app-shell';
import { TennisBallMark } from '@/components/brand/tennis-ball-mark';
import { Button } from '@/components/ui/button';

async function AccessDenied() {
  const t = await getTranslations('Errors');
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md space-y-4 text-center">
        <TennisBallMark className="mx-auto size-12" />
        <h1 className="text-2xl font-semibold tracking-tight">{t('accessDeniedTitle')}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t('accessDeniedDescription')}
        </p>
        <form action={logoutAction} className="pt-2">
          <Button type="submit" variant="outline">
            {t('signOutAction')}
          </Button>
        </form>
      </div>
    </main>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  let ctx: OrgContext;

  try {
    ctx = await requireOrgContext();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect({ href: '/login', locale });
    }
    if (error instanceof ForbiddenError) {
      return <AccessDenied />;
    }
    throw error;
  }

  const [navT, rolesT] = await Promise.all([getTranslations('Nav'), getTranslations('Roles')]);
  const roleLabels = ctx.roles.map((role) => rolesT(role));

  const navItems: ShellNavItem[] = [
    { href: '/dashboard', label: navT('dashboard'), icon: 'dashboard' },
  ];
  if (ctx.permissions.includes('settings:view')) {
    navItems.push({ href: '/settings', label: navT('settings'), icon: 'settings' });
  }

  return (
    <AppShell
      organizationName={ctx.organization.name}
      userName={ctx.user.name}
      userEmail={ctx.user.email}
      initials={getInitials(ctx.user.name)}
      roleLabels={roleLabels}
      navItems={navItems}
    >
      {children}
    </AppShell>
  );
}
