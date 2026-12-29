import { getLocale, getTranslations } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { ForbiddenError, UnauthorizedError } from '@/lib/errors';
import { getInitials } from '@/lib/format';
import { requireOrgContext, type OrgContext } from '@/modules/organizations/context';
import type { Permission } from '@/modules/auth/permissions';
import { getMemberScope, hasClubWideMemberScope } from '@/modules/members/service';
import { getUnreadNotificationCount } from '@/modules/notifications/service';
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

  const [navT, rolesT, scope, notificationUnreadCount] = await Promise.all([
    getTranslations('Nav'),
    getTranslations('Roles'),
    getMemberScope(ctx),
    getUnreadNotificationCount(ctx.organizationId, ctx.user.id),
  ]);
  const roleLabels = ctx.roles.map((role) => rolesT(role));
  const has = (permission: Permission) => ctx.permissions.includes(permission);
  const canSeePortal =
    scope.self !== null || scope.juniors.length > 0 || ctx.roles.includes('member');

  const navItems: ShellNavItem[] = [
    { href: '/dashboard', label: navT('dashboard'), icon: 'dashboard' },
  ];
  if (hasClubWideMemberScope(ctx)) {
    navItems.push({ href: '/members', label: navT('members'), icon: 'members' });
  }
  if (has('invitations:invite_members') || has('invitations:invite_staff')) {
    navItems.push({ href: '/invitations', label: navT('invitations'), icon: 'invitations' });
  }
  if (has('users:manage')) {
    navItems.push({ href: '/staff', label: navT('staff'), icon: 'staff' });
  }
  if (has('plans:view') && hasClubWideMemberScope(ctx)) {
    navItems.push({ href: '/plans', label: navT('plans'), icon: 'plans' });
  }
  if (has('discounts:manage') && hasClubWideMemberScope(ctx)) {
    navItems.push({ href: '/discounts', label: navT('discounts'), icon: 'discounts' });
  }
  if (has('invoices:view')) {
    navItems.push({ href: '/invoices', label: navT('invoices'), icon: 'invoices' });
  }
  if (hasClubWideMemberScope(ctx) && (has('payments:record') || has('payments:reconcile'))) {
    navItems.push({ href: '/payments', label: navT('payments'), icon: 'payments' });
  }
  if (hasClubWideMemberScope(ctx) && has('expenses:view')) {
    navItems.push({ href: '/expenses', label: navT('expenses'), icon: 'expenses' });
  }
  if (hasClubWideMemberScope(ctx) && has('reports:view')) {
    navItems.push({ href: '/reports', label: navT('reports'), icon: 'reports' });
  }
  if (hasClubWideMemberScope(ctx) && has('announcements:send')) {
    navItems.push({
      href: '/announcements',
      label: navT('announcements'),
      icon: 'announcements',
    });
  }
  if (has('invoices:manage') && hasClubWideMemberScope(ctx)) {
    navItems.push({ href: '/billing', label: navT('billing'), icon: 'billing' });
  }
  if (hasClubWideMemberScope(ctx) && has('classes:view')) {
    navItems.push({ href: '/programs', label: navT('programs'), icon: 'programs' });
  }
  if (ctx.roles.includes('member') && has('enrollments:self')) {
    navItems.push({ href: '/classes', label: navT('classes'), icon: 'classes' });
  }
  if (has('bookings:view')) {
    navItems.push({ href: '/calendar', label: navT('calendar'), icon: 'calendar' });
  }
  if (hasClubWideMemberScope(ctx) && has('bookings:view')) {
    navItems.push({ href: '/bookings', label: navT('bookings'), icon: 'bookings' });
  }
  if (hasClubWideMemberScope(ctx) && has('bookings:manage')) {
    navItems.push({ href: '/facilities', label: navT('facilities'), icon: 'facilities' });
  }
  if (canSeePortal) {
    navItems.push({ href: '/profile', label: navT('profile'), icon: 'profile' });
  }
  if (has('settings:view')) {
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
      notificationUnreadCount={notificationUnreadCount}
    >
      {children}
    </AppShell>
  );
}
