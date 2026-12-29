'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  CalendarDays,
  CircleUserRound,
  CreditCard,
  FileText,
  GraduationCap,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  Percent,
  ReceiptText,
  RefreshCcw,
  Settings,
  UserCog,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { TennisBallMark } from '@/components/brand/tennis-ball-mark';
import { logoutAction } from '@/modules/auth/actions';

export type ShellNavIcon =
  | 'dashboard'
  | 'members'
  | 'invitations'
  | 'staff'
  | 'plans'
  | 'discounts'
  | 'invoices'
  | 'payments'
  | 'expenses'
  | 'reports'
  | 'announcements'
  | 'billing'
  | 'programs'
  | 'classes'
  | 'calendar'
  | 'bookings'
  | 'facilities'
  | 'profile'
  | 'settings';

export type ShellNavHref =
  | '/dashboard'
  | '/members'
  | '/invitations'
  | '/staff'
  | '/plans'
  | '/discounts'
  | '/invoices'
  | '/payments'
  | '/expenses'
  | '/reports'
  | '/announcements'
  | '/billing'
  | '/programs'
  | '/classes'
  | '/calendar'
  | '/bookings'
  | '/facilities'
  | '/profile'
  | '/settings';

export interface ShellNavItem {
  href: ShellNavHref;
  label: string;
  icon: ShellNavIcon;
}

export interface AppShellProps {
  children: React.ReactNode;
  organizationName: string;
  userName: string;
  userEmail: string;
  initials: string;
  roleLabels: string[];
  navItems: ShellNavItem[];
  /** Unread in-app notifications for the signed-in user (rendered in the bell badge). */
  notificationUnreadCount: number;
}

const NAV_ICONS: Record<ShellNavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  members: Users,
  invitations: Mail,
  staff: UserCog,
  plans: Layers,
  discounts: Percent,
  invoices: FileText,
  payments: CreditCard,
  expenses: ReceiptText,
  reports: BarChart3,
  announcements: Megaphone,
  billing: RefreshCcw,
  programs: BookOpen,
  classes: GraduationCap,
  calendar: CalendarDays,
  bookings: CalendarClock,
  facilities: Building2,
  profile: UserRound,
  settings: Settings,
};

function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

const BOTTOM_LINK_CLASS =
  'flex min-w-[4.25rem] flex-1 shrink-0 flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none';

function NavLinks({ items, onNavigate }: { items: ShellNavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="space-y-1">
      {items.map((item) => {
        const Icon = NAV_ICONS[item.icon];
        const active = isActivePath(pathname, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring/70 focus-visible:outline-none',
                active
                  ? 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm'
                  : 'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Icon className="size-[18px]" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function UserSummary({
  userName,
  userEmail,
  initials,
  tone,
}: {
  userName: string;
  userEmail: string;
  initials: string;
  tone: 'sidebar' | 'light';
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          tone === 'sidebar'
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'bg-primary text-primary-foreground',
        )}
        aria-hidden="true"
      >
        {initials}
      </div>
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'truncate text-sm font-medium',
            tone === 'sidebar' ? 'text-sidebar-foreground' : 'text-foreground',
          )}
        >
          {userName}
        </p>
        <p
          className={cn(
            'truncate text-xs',
            tone === 'sidebar' ? 'text-sidebar-foreground/65' : 'text-muted-foreground',
          )}
        >
          {userEmail}
        </p>
      </div>
    </div>
  );
}

/**
 * Responsive application shell:
 * - Desktop (lg+): fixed dark sidebar with brand, navigation, user + sign out.
 * - Mobile: sticky top bar with drawer navigation, bottom tab bar and an
 *   account sheet. Paddings respect device safe areas.
 */
export function AppShell({
  children,
  organizationName,
  userName,
  userEmail,
  initials,
  roleLabels,
  navItems,
  notificationUnreadCount,
}: AppShellProps) {
  const t = useTranslations('Nav');
  const tc = useTranslations('Common');
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  return (
    <div className="min-h-dvh bg-background">
      {/* Keyboard users can jump straight to the page content. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg focus:ring-2 focus:ring-ring/60 focus:outline-none"
      >
        {tc('skipToContent')}
      </a>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[17rem] flex-col bg-sidebar text-sidebar-foreground lg:flex">
        <div className="flex h-16 items-center gap-3 px-5">
          <TennisBallMark className="size-9" />
          <p className="min-w-0 flex-1 truncate text-sm leading-tight font-semibold tracking-tight">
            {organizationName}
          </p>
        </div>
        <div className="mx-5 h-px bg-sidebar-border" aria-hidden="true" />
        <nav aria-label={t('sectionMain')} className="flex-1 overflow-y-auto px-3 py-4">
          <NavLinks items={navItems} />
        </nav>
        <div className="border-t border-sidebar-border p-4">
          <div className="mb-3">
            <UserSummary
              userName={userName}
              userEmail={userEmail}
              initials={initials}
              tone="sidebar"
            />
          </div>
          <form action={logoutAction}>
            <Button
              type="submit"
              variant="ghost"
              className="w-full justify-start text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            >
              <LogOut className="size-4" aria-hidden="true" />
              {t('signOut')}
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col lg:pl-[17rem]">
        {/* Mobile top bar */}
        <header className="pt-safe sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-4">
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="-ml-1 shrink-0"
                  aria-label={t('openMenu')}
                >
                  <Menu className="size-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                closeLabel={tc('close')}
                aria-describedby={undefined}
                className="gap-0 bg-sidebar p-0 text-sidebar-foreground [&>button]:text-sidebar-foreground/80 [&>button:hover]:bg-sidebar-accent [&>button:hover]:text-sidebar-accent-foreground"
              >
                <SheetHeader className="px-5 pt-5 pb-4 pr-14">
                  <SheetTitle className="flex items-center gap-3 text-sidebar-foreground">
                    <TennisBallMark className="size-8 shrink-0" />
                    <span className="truncate text-sm font-semibold">{organizationName}</span>
                  </SheetTitle>
                </SheetHeader>
                <div className="mx-5 h-px bg-sidebar-border" aria-hidden="true" />
                <nav aria-label={t('sectionMain')} className="flex-1 overflow-y-auto px-3 py-4">
                  <NavLinks items={navItems} onNavigate={() => setMenuOpen(false)} />
                </nav>
                <div className="border-t border-sidebar-border p-4">
                  <div className="mb-3">
                    <UserSummary
                      userName={userName}
                      userEmail={userEmail}
                      initials={initials}
                      tone="sidebar"
                    />
                  </div>
                  <form action={logoutAction}>
                    <Button
                      type="submit"
                      variant="ghost"
                      className="w-full justify-start text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    >
                      <LogOut className="size-4" aria-hidden="true" />
                      {t('signOut')}
                    </Button>
                  </form>
                </div>
              </SheetContent>
            </Sheet>

            <Link
              href="/dashboard"
              className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            >
              <TennisBallMark className="size-7 shrink-0" />
              <span className="truncate text-sm font-semibold tracking-tight">
                {organizationName}
              </span>
            </Link>

            <div className="flex shrink-0 items-center gap-1">
              <NotificationBell initialUnreadCount={notificationUnreadCount} />
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:outline-none"
              >
                <span className="sr-only">{t('account')}</span>
                <span aria-hidden="true">{initials}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Desktop top bar */}
        <header className="sticky top-0 z-20 hidden h-14 items-center justify-between gap-4 border-b border-border bg-background/85 px-8 backdrop-blur lg:flex">
          <div className="flex flex-wrap items-center gap-1.5">
            {roleLabels.map((label) => (
              <Badge key={label} variant="secondary">
                {label}
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2.5">
            <NotificationBell initialUnreadCount={notificationUnreadCount} />
            <span className="text-sm text-muted-foreground">{userName}</span>
            <span
              className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              aria-hidden="true"
            >
              {initials}
            </span>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 px-4 pt-5 pb-28 focus:outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-12"
        >
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav aria-label={t('sectionMain')} className="bottom-safe fixed inset-x-3 z-30 lg:hidden">
        <div className="flex items-stretch gap-1 rounded-2xl border border-border bg-card/95 p-1.5 shadow-lg shadow-primary/10 backdrop-blur">
          {/* Destinations scroll horizontally when the role has many sections; the drawer always lists all of them. */}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {navItems.map((item) => {
              const Icon = NAV_ICONS[item.icon];
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    BOTTOM_LINK_CLASS,
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="size-5" aria-hidden="true" />
                  <span className="w-full truncate text-center">{item.label}</span>
                </Link>
              );
            })}
          </div>
          <div className="my-auto h-9 w-px shrink-0 bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setAccountOpen(true)}
            className={cn(
              BOTTOM_LINK_CLASS,
              'min-w-0 flex-none basis-14 text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <CircleUserRound className="size-5" aria-hidden="true" />
            <span className="w-full truncate text-center">{t('account')}</span>
          </button>
        </div>
      </nav>

      {/* Mobile account sheet */}
      <Sheet open={accountOpen} onOpenChange={setAccountOpen}>
        <SheetContent side="bottom" closeLabel={tc('close')} className="pb-safe">
          <SheetHeader className="px-5 pt-5 pr-14">
            <SheetTitle>{t('account')}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-5">
            <UserSummary
              userName={userName}
              userEmail={userEmail}
              initials={initials}
              tone="light"
            />
            <div className="flex flex-wrap gap-1.5">
              {roleLabels.map((label) => (
                <Badge key={label} variant="secondary">
                  {label}
                </Badge>
              ))}
            </div>
          </div>
          <SheetFooter className="px-5 pt-2 pb-2">
            <form action={logoutAction}>
              <Button type="submit" variant="outline" className="w-full">
                <LogOut className="size-4" aria-hidden="true" />
                {t('signOut')}
              </Button>
            </form>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
