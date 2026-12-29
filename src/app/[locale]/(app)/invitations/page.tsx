import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, Mail, Search } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { ForbiddenError } from '@/lib/errors';
import { isRoleKey } from '@/modules/auth/permissions';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listInvitations, type SafeInvitation } from '@/modules/invitations/service';
import {
  INVITATION_KINDS,
  INVITATION_STATUSES,
  type InvitationKind,
  type InvitationStatus,
} from '@/modules/invitations/validation';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { InvitationActions } from '@/components/invitations/invitation-actions';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Invitations');
  return { title: t('metaTitle') };
}

interface InvitationsSearchParams {
  q?: string | string[];
  status?: string | string[];
  kind?: string | string[];
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

const KIND_BADGE: Record<InvitationKind, 'secondary' | 'accent' | 'default'> = {
  member: 'secondary',
  guardian: 'accent',
  staff: 'default',
};

const STATUS_BADGE: Record<InvitationStatus, 'accent' | 'success' | 'outline' | 'destructive'> = {
  pending: 'accent',
  accepted: 'success',
  revoked: 'destructive',
  expired: 'outline',
};

export default async function InvitationsPage({
  searchParams,
}: {
  searchParams: Promise<InvitationsSearchParams>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const canInviteMembers = ctx.permissions.includes('invitations:invite_members');
  const canInviteStaff = ctx.permissions.includes('invitations:invite_staff');
  if (!canInviteMembers && !canInviteStaff) return <ForbiddenCard />;

  const sp = await searchParams;
  const q = first(sp.q).trim().slice(0, 120);
  const rawStatus = first(sp.status);
  const status: InvitationStatus | undefined = (INVITATION_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as InvitationStatus)
    : undefined;
  const rawKind = first(sp.kind);
  const kind: InvitationKind | undefined = (INVITATION_KINDS as readonly string[]).includes(rawKind)
    ? (rawKind as InvitationKind)
    : undefined;

  let invitations: SafeInvitation[];
  try {
    invitations = await listInvitations(ctx, {
      q: q || undefined,
      status,
      kind,
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const [t, rolesT] = await Promise.all([getTranslations('Invitations'), getTranslations('Roles')]);
  const { settings } = ctx;
  const formatDateTime = (value: Date) =>
    formatDateTimeInTimeZone(value, settings.timezone, settings.locale);
  const filtersActive = Boolean(q || status || kind);
  const availableKinds: InvitationKind[] = canInviteStaff
    ? [...INVITATION_KINDS]
    : ['member', 'guardian'];
  const kindLabel = (value: InvitationKind) =>
    value === 'member'
      ? t('kindMember')
      : value === 'guardian'
        ? t('kindGuardian')
        : t('kindStaff');
  const statusLabel = (value: InvitationStatus) =>
    value === 'pending'
      ? t('statusPending')
      : value === 'accepted'
        ? t('statusAccepted')
        : value === 'revoked'
          ? t('statusRevoked')
          : t('statusExpired');
  const roleLabel = (roleKey: string) => (isRoleKey(roleKey) ? rolesT(roleKey) : roleKey);

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t('subtitle')}
          </p>
        </div>
        {ctx.permissions.includes('users:manage') ? (
          <Link
            href="/staff"
            className={buttonVariants({ variant: 'outline', className: 'sm:shrink-0' })}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {t('backToStaff')}
          </Link>
        ) : null}
      </header>

      <Card className="gap-0 py-0">
        <CardContent className="p-4 sm:p-5">
          <form
            method="get"
            action="/invitations"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12"
          >
            <div className="space-y-2 sm:col-span-2 lg:col-span-5">
              <Label htmlFor="invitations-q">{t('searchLabel')}</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="invitations-q"
                  name="q"
                  type="search"
                  defaultValue={q}
                  placeholder={t('searchPlaceholder')}
                  maxLength={120}
                  className="pl-9"
                />
              </div>
            </div>
            <div className="space-y-2 lg:col-span-3">
              <Label htmlFor="invitations-status">{t('statusFilterLabel')}</Label>
              <Select id="invitations-status" name="status" defaultValue={status ?? ''}>
                <option value="">{t('allStatuses')}</option>
                <option value="pending">{t('statusPending')}</option>
                <option value="accepted">{t('statusAccepted')}</option>
                <option value="expired">{t('statusExpired')}</option>
                <option value="revoked">{t('statusRevoked')}</option>
              </Select>
            </div>
            <div className="space-y-2 lg:col-span-2">
              <Label htmlFor="invitations-kind">{t('kindFilterLabel')}</Label>
              <Select id="invitations-kind" name="kind" defaultValue={kind ?? ''}>
                <option value="">{t('allKinds')}</option>
                {availableKinds.map((value) => (
                  <option key={value} value={value}>
                    {kindLabel(value)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row sm:items-end lg:col-span-2 lg:flex-col">
              <button type="submit" className={buttonVariants({ className: 'w-full' })}>
                <Search className="size-4" aria-hidden="true" />
                {t('filterSubmit')}
              </button>
              {filtersActive ? (
                <Link
                  href="/invitations"
                  className={buttonVariants({ variant: 'ghost', className: 'w-full' })}
                >
                  {t('clearFilters')}
                </Link>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{t('listTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('listDescription')}</p>
      </section>

      {invitations.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
              <Mail className="size-6" aria-hidden="true" />
            </span>
            <p className="text-base font-semibold">{t('emptyTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('emptyDescription')}
            </p>
            {canInviteStaff && ctx.permissions.includes('users:manage') ? (
              <Link href="/staff" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                {t('backToStaff')}
              </Link>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {invitations.map((invitation) => (
            <li key={invitation.id}>
              <Card className="gap-0 py-0">
                <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="min-w-0 font-medium break-all">{invitation.email}</p>
                      <Badge variant={KIND_BADGE[invitation.kind]}>
                        {kindLabel(invitation.kind)}
                      </Badge>
                      <Badge variant={STATUS_BADGE[invitation.status]}>
                        {statusLabel(invitation.status)}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {invitation.kind === 'staff' ? (
                        <span>{t('roleLabel', { role: roleLabel(invitation.intendedRole) })}</span>
                      ) : null}
                      {invitation.kind === 'guardian' && invitation.relationship ? (
                        <span>{invitation.relationship}</span>
                      ) : null}
                      {invitation.memberName && invitation.memberId ? (
                        <Link
                          href={`/members/${invitation.memberId}`}
                          className="font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {t('relatedMember', { name: invitation.memberName })}
                        </Link>
                      ) : null}
                      <span>{t('createdOn', { date: formatDateTime(invitation.createdAt) })}</span>
                      {invitation.status === 'pending' || invitation.status === 'expired' ? (
                        <span>
                          {t('expiresOn', { date: formatDateTime(invitation.expiresAt) })}
                        </span>
                      ) : null}
                      {invitation.acceptedAt ? (
                        <span>
                          {t('acceptedOn', { date: formatDateTime(invitation.acceptedAt) })}
                        </span>
                      ) : null}
                      {invitation.revokedAt ? (
                        <span>
                          {t('revokedOn', { date: formatDateTime(invitation.revokedAt) })}
                        </span>
                      ) : null}
                      {invitation.invitedByName ? (
                        <span>{t('invitedBy', { name: invitation.invitedByName })}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="sm:shrink-0">
                    <InvitationActions invitationId={invitation.id} status={invitation.status} />
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
