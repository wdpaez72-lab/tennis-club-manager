import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowRight, Info, Mail, ShieldCheck, UserCog, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getInitials } from '@/lib/format';
import { ROLE_KEYS } from '@/modules/auth/permissions';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { canAssignRoles, listOrganizationUsers } from '@/modules/users/service';
import { STAFF_INVITE_ROLES } from '@/modules/invitations/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { InviteStaffForm } from '@/components/staff/invite-staff-form';
import { RoleAssignForm, RoleRemovalForm } from '@/components/staff/role-manager';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Staff');
  return { title: t('metaTitle') };
}

export default async function StaffPage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('users:manage')) {
    return <ForbiddenCard />;
  }

  let users;
  try {
    users = await listOrganizationUsers(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const [t, rolesT, navT] = await Promise.all([
    getTranslations('Staff'),
    getTranslations('Roles'),
    getTranslations('Nav'),
  ]);
  const canAssign = canAssignRoles(ctx);
  const canInviteStaff = ctx.permissions.includes('invitations:invite_staff');
  const canSeeInvitations =
    ctx.permissions.includes('invitations:invite_members') || canInviteStaff;
  const inviteRoleOptions = STAFF_INVITE_ROLES.filter((role) => role !== 'admin' || canAssign).map(
    (role) => ({ value: role, label: rolesT(role) }),
  );
  const adminRestricted = !canAssign;

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Users className="size-5 text-primary" aria-hidden="true" />
              {t('usersTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('usersDescription')}</p>
          </div>

          {!canAssign ? (
            <Alert>
              <ShieldCheck className="size-4" aria-hidden="true" />
              <AlertDescription>{t('noAssignPermission')}</AlertDescription>
            </Alert>
          ) : (
            <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {t('lastAdminHint')}
            </p>
          )}

          {users.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                {t('noUsers')}
              </CardContent>
            </Card>
          ) : (
            <ul className="space-y-3">
              {users.map((user) => {
                const assignable = ROLE_KEYS.filter((role) => !user.roles.includes(role)).map(
                  (role) => ({ value: role, label: rolesT(role) }),
                );
                return (
                  <li key={user.id}>
                    <Card className="gap-4 py-5">
                      <CardContent className="space-y-4 px-5">
                        <div className="flex items-start gap-3">
                          <span
                            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-primary"
                            aria-hidden="true"
                          >
                            {getInitials(user.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium break-words">{user.name}</p>
                              {user.isSelf ? <Badge variant="accent">{t('youBadge')}</Badge> : null}
                            </div>
                            <p className="text-xs break-all text-muted-foreground">{user.email}</p>
                            {user.memberId ? (
                              <Link
                                href={`/members/${user.memberId}`}
                                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
                              >
                                {t('viewMemberProfile')}
                              </Link>
                            ) : null}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                            {t('rolesLabel')}
                          </p>
                          <div className="flex flex-wrap items-start gap-2">
                            {user.roles.map((role) =>
                              canAssign ? (
                                <RoleRemovalForm
                                  key={role}
                                  userId={user.id}
                                  roleKey={role}
                                  roleLabel={rolesT(role)}
                                />
                              ) : (
                                <Badge key={role} variant="secondary">
                                  {rolesT(role)}
                                </Badge>
                              ),
                            )}
                          </div>
                        </div>

                        {canAssign && assignable.length > 0 ? (
                          <RoleAssignForm userId={user.id} options={assignable} />
                        ) : null}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="space-y-6 xl:sticky xl:top-24 xl:self-start">
          {canInviteStaff ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <Mail className="size-4" aria-hidden="true" />
                  </span>
                  {t('inviteTitle')}
                </CardTitle>
                <CardDescription>{t('inviteDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <InviteStaffForm roleOptions={inviteRoleOptions} />
                {adminRestricted ? (
                  <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                    <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    {t('adminRoleRestricted')}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {canSeeInvitations ? (
            <Card>
              <CardContent className="flex flex-col gap-3 py-5">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <UserCog className="size-4 text-primary" aria-hidden="true" />
                  {navT('invitations')}
                </p>
                <Link
                  href="/invitations"
                  className={buttonVariants({ variant: 'outline', className: 'w-full' })}
                >
                  {t('invitationsLink')}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
