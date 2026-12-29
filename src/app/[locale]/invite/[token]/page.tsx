import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CircleAlert, CircleCheck, Clock, MailX, ShieldX } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { isRoleKey } from '@/modules/auth/permissions';
import { getOrganizationBrandSafe } from '@/modules/organizations/branding';
import { getInvitationPublicInfo } from '@/modules/invitations/service';
import { InviteAcceptForm } from '@/components/invitations/invite-accept-form';
import { TennisBallMark } from '@/components/brand/tennis-ball-mark';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const DEFAULT_LOCALE = 'es-CO';
const DEFAULT_TIME_ZONE = 'America/Bogota';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('InviteAccept');
  return { title: t('metaTitle') };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [t, metaT, rolesT, brand, info] = await Promise.all([
    getTranslations('InviteAccept'),
    getTranslations('Metadata'),
    getTranslations('Roles'),
    getOrganizationBrandSafe(),
    getInvitationPublicInfo(token),
  ]);
  const appName = info.organizationName ?? brand?.name ?? metaT('fallbackName');

  const roleDescription =
    info.kind === 'guardian' && info.memberName
      ? t('roleGuardian', { member: info.memberName })
      : info.kind === 'staff' && info.intendedRole
        ? t('roleStaff', {
            role: isRoleKey(info.intendedRole) ? rolesT(info.intendedRole) : info.intendedRole,
          })
        : t('roleMember');

  const expiresLabel =
    info.expiresAt !== null
      ? formatDateTimeInTimeZone(info.expiresAt, DEFAULT_TIME_ZONE, DEFAULT_LOCALE)
      : null;

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -right-24 size-80 rounded-full bg-primary/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-24 size-80 rounded-full bg-accent/20 blur-3xl"
      />
      <div className="relative flex w-full max-w-md flex-col gap-6">
        <div className="flex items-center justify-center gap-3">
          <TennisBallMark className="size-10 shrink-0" />
          <span className="truncate text-lg font-semibold tracking-tight">{appName}</span>
        </div>

        {info.status === 'pending' ? (
          <Card className="gap-5 border-border/80 py-7 shadow-xl shadow-primary/5">
            <CardHeader className="space-y-3">
              <div className="space-y-1.5">
                <CardTitle className="text-2xl">{t('title')}</CardTitle>
                <CardDescription>{t('subtitle')}</CardDescription>
              </div>
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3.5 text-sm leading-relaxed">
                <Badge variant="secondary" className="max-w-full break-all whitespace-normal">
                  {t('invitedTo', { email: info.email ?? '' })}
                </Badge>
                <p className="font-medium">{t('greeting', { club: appName })}</p>
                <p className="text-muted-foreground">{roleDescription}</p>
                {expiresLabel ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                    {t('expiresOn', { date: expiresLabel })}
                  </p>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <InviteAcceptForm token={token} />
              <p className="text-center text-xs leading-relaxed text-muted-foreground">
                {t('questionsHelp')}
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="gap-5 border-border/80 py-7 text-center shadow-xl shadow-primary/5">
            <CardContent className="flex flex-col items-center gap-3 px-6">
              <span
                className={
                  info.status === 'accepted'
                    ? 'flex size-14 items-center justify-center rounded-2xl bg-success/15 text-success'
                    : 'flex size-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive'
                }
                aria-hidden="true"
              >
                {info.status === 'accepted' ? (
                  <CircleCheck className="size-7" />
                ) : info.status === 'revoked' ? (
                  <ShieldX className="size-7" />
                ) : info.status === 'expired' ? (
                  <MailX className="size-7" />
                ) : (
                  <CircleAlert className="size-7" />
                )}
              </span>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {info.status === 'accepted'
                    ? t('usedTitle')
                    : info.status === 'revoked'
                      ? t('revokedTitle')
                      : info.status === 'expired'
                        ? t('expiredTitle')
                        : t('invalidTitle')}
                </h1>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {info.status === 'accepted'
                    ? t('usedDescription')
                    : info.status === 'revoked'
                      ? t('revokedDescription')
                      : info.status === 'expired'
                        ? t('expiredDescription')
                        : t('invalidDescription')}
                </p>
              </div>
              <div className="flex flex-col items-center gap-2 pt-2">
                <Link href="/login" className={buttonVariants({ className: 'w-full' })}>
                  {t('goToLogin')}
                </Link>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t('questionsHelp')}
                </p>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
