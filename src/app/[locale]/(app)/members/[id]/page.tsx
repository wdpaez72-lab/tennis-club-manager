import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  IdCard,
  Info,
  Link2,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateOnly, getInitials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import {
  canViewMedicalNotes,
  getMember,
  hasClubWideMemberScope,
  listGuardianCandidates,
  listGuardians,
  listGuardedJuniors,
  type MemberView,
} from '@/modules/members/service';
import { setMemberStatusAction, unlinkGuardianAction } from '@/modules/members/actions';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { InviteGuardianForm } from '@/components/invitations/invite-guardian-form';
import { InviteMemberForm } from '@/components/invitations/invite-member-form';
import { LinkGuardianForm } from '@/components/members/link-guardian-form';
import { MemberBillingTab } from '@/components/billing/member-billing-tab';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('MemberDetail');
  return { title: t('metaTitle') };
}

type TabKey = 'profile' | 'family' | 'billing' | 'bookings';

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words sm:text-right">{children}</dd>
    </div>
  );
}

function SectionCard({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description?: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          {title}
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export default async function MemberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { id } = await params;
  const sp = await searchParams;

  const [t, membersT, gT, invT] = await Promise.all([
    getTranslations('MemberDetail'),
    getTranslations('Members'),
    getTranslations('Guardians'),
    getTranslations('Invitations'),
  ]);

  let member: MemberView;
  try {
    member = await getMember(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={t('notFoundTitle')}
          description={t('notFoundDescription')}
          backHref="/members"
          backLabel={t('backToMembers')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { settings } = ctx;
  const clubWide = hasClubWideMemberScope(ctx);
  const canManage = clubWide && ctx.permissions.includes('members:manage');
  const canManageGuardians = clubWide && ctx.permissions.includes('guardians:manage');
  const canInviteMembers = clubWide && ctx.permissions.includes('invitations:invite_members');
  const canViewMedical = canViewMedicalNotes(ctx);
  const canViewBilling = ctx.permissions.includes('members:view_billing');
  const isJunior = member.category === 'junior';

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'profile', label: t('tabProfile') },
    { key: 'family', label: t('tabFamily') },
    ...(canViewBilling ? [{ key: 'billing' as const, label: t('tabBilling') }] : []),
    { key: 'bookings', label: t('tabBookings') },
  ];
  const requestedTab = first(sp.tab);
  const activeTab: TabKey = tabs.some((tab) => tab.key === requestedTab)
    ? (requestedTab as TabKey)
    : 'profile';

  const localizedCategory = isJunior ? membersT('categoryJunior') : membersT('categoryAdult');
  const localizedStatus =
    member.status === 'active' ? membersT('statusActive') : membersT('statusInactive');

  // Family tab data is only loaded when the tab is visible.
  const guardians = activeTab === 'family' ? await listGuardians(ctx, member.id) : [];
  const candidates =
    activeTab === 'family' && canManageGuardians && isJunior
      ? await listGuardianCandidates(ctx, member.id)
      : [];
  const guardedJuniors =
    activeTab === 'family' && clubWide && member.userId
      ? await listGuardedJuniors(ctx, member.userId)
      : [];

  const dateFmt = (value: string) => formatDateOnly(value, settings.locale);

  return (
    <div className="space-y-6 lg:space-y-8">
      <div className="space-y-4">
        <Link
          href="/members"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToMembers')}
        </Link>

        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span
              className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary text-base font-semibold text-primary-foreground"
              aria-hidden="true"
            >
              {getInitials(member.fullName)}
            </span>
            <div className="min-w-0 space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
                {member.fullName}
              </h1>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant={isJunior ? 'accent' : 'secondary'}>
                  {localizedCategory} · {member.age}
                </Badge>
                <Badge variant={member.status === 'active' ? 'success' : 'outline'}>
                  {localizedStatus}
                </Badge>
                {member.hasAccount ? <Badge variant="outline">{t('accountTitle')}</Badge> : null}
              </div>
            </div>
          </div>

          {canManage ? (
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <Link
                href={`/members/${member.id}/edit`}
                className={buttonVariants({ variant: 'outline' })}
              >
                <Pencil className="size-4" aria-hidden="true" />
                {t('edit')}
              </Link>
              <form action={setMemberStatusAction}>
                <input type="hidden" name="memberId" value={member.id} />
                <input
                  type="hidden"
                  name="status"
                  value={member.status === 'active' ? 'inactive' : 'active'}
                />
                <SubmitButton
                  variant={member.status === 'active' ? 'outline' : 'default'}
                  pendingChildren={member.status === 'active' ? t('archiving') : t('reactivating')}
                >
                  {member.status === 'active' ? (
                    <Archive className="size-4" aria-hidden="true" />
                  ) : (
                    <ArchiveRestore className="size-4" aria-hidden="true" />
                  )}
                  {member.status === 'active' ? t('archive') : t('reactivate')}
                </SubmitButton>
              </form>
            </div>
          ) : null}
        </header>

        {member.status === 'inactive' ? (
          <Alert>
            <Info className="size-4" aria-hidden="true" />
            <AlertDescription>{t('archivedNotice')}</AlertDescription>
          </Alert>
        ) : null}

        {!clubWide ? (
          <Alert>
            <ShieldCheck className="size-4" aria-hidden="true" />
            <AlertDescription>{t('profileReadOnlyNotice')}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      <nav
        aria-label={t('tabsLabel')}
        className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1"
      >
        {tabs.map((tab) => {
          const active = tab.key === activeTab;
          return (
            <Link
              key={tab.key}
              href={`/members/${member.id}?tab=${tab.key}`}
              aria-current={active ? 'page' : undefined}
              scroll={false}
              className={cn(
                'flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
                active
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      {activeTab === 'profile' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="space-y-6">
            <SectionCard title={t('personalTitle')} icon={IdCard}>
              <dl className="space-y-3.5">
                <DetailRow label={t('birthDateLabel')}>{dateFmt(member.birthDate)}</DetailRow>
                <DetailRow label={t('ageLabel')}>{member.age}</DetailRow>
                <DetailRow label={t('categoryLabel')}>{localizedCategory}</DetailRow>
                <DetailRow label={t('statusLabel')}>{localizedStatus}</DetailRow>
                <DetailRow label={t('documentLabel')}>
                  {[member.documentType, member.documentNumber].filter(Boolean).join(' ') || '—'}
                </DetailRow>
                <DetailRow label={t('joinedAtLabel')}>{dateFmt(member.joinedAt)}</DetailRow>
              </dl>
            </SectionCard>

            <SectionCard title={t('contactTitle')} icon={Phone}>
              <dl className="space-y-3.5">
                <DetailRow label={t('emailLabel')}>{member.email ?? '—'}</DetailRow>
                <DetailRow label={t('phoneLabel')}>{member.phone ?? '—'}</DetailRow>
                <DetailRow label={t('addressLabel')}>{member.address ?? '—'}</DetailRow>
              </dl>
            </SectionCard>

            <SectionCard title={t('emergencyTitle')} icon={Phone}>
              {member.emergencyContactName || member.emergencyContactPhone ? (
                <dl className="space-y-3.5">
                  <DetailRow label={t('emergencyNameLabel')}>
                    {member.emergencyContactName ?? '—'}
                  </DetailRow>
                  <DetailRow label={t('emergencyPhoneLabel')}>
                    {member.emergencyContactPhone ?? '—'}
                  </DetailRow>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">—</p>
              )}
            </SectionCard>
          </div>

          <div className="space-y-6">
            <SectionCard title={t('accountTitle')} icon={Mail}>
              {member.userId ? (
                <div className="space-y-2 text-sm">
                  <p className="font-medium">{t('accountTitle')}</p>
                  <p className="leading-relaxed text-muted-foreground">
                    {t('accountLinkedDescription', { email: member.email ?? '—' })}
                  </p>
                </div>
              ) : isJunior ? (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t('accountNoneJuniorDescription')}
                </p>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t('accountNoneAdultDescription')}
                  </p>
                  {canInviteMembers ? (
                    <div className="space-y-3">
                      <p className="text-sm font-medium">{invT('inviteMemberTitle')}</p>
                      <InviteMemberForm memberId={member.id} memberEmail={member.email} />
                    </div>
                  ) : null}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title={t('medicalTitle')}
              icon={ShieldCheck}
              description={t('medicalNotesHelp')}
            >
              {canViewMedical ? (
                member.medicalNotes && member.medicalNotes.trim() !== '' ? (
                  <p className="text-sm leading-relaxed whitespace-pre-line">
                    {member.medicalNotes}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">{t('noMedicalNotes')}</p>
                )
              ) : (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t('medicalNotesRestricted')}
                </p>
              )}
            </SectionCard>

            <SectionCard title={t('notesTitle')} icon={Users}>
              {clubWide ? (
                member.notes && member.notes.trim() !== '' ? (
                  <p className="text-sm leading-relaxed whitespace-pre-line">{member.notes}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">{t('noNotes')}</p>
                )
              ) : (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t('notesRestricted')}
                </p>
              )}
            </SectionCard>
          </div>
        </div>
      ) : null}

      {activeTab === 'family' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="space-y-6">
            {isJunior ? (
              <SectionCard
                title={t('familyTitle')}
                description={t('familyDescription')}
                icon={Users}
              >
                {guardians.length === 0 ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t('noGuardians')}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {guardians.map((guardian) => {
                      const displayName =
                        guardian.guardianName ?? guardian.guardianEmail ?? gT('pendingName');
                      const showEmail =
                        guardian.guardianName !== null &&
                        guardian.guardianEmail !== null &&
                        guardian.guardianEmail !== guardian.guardianName;
                      return (
                        <li
                          key={guardian.id}
                          className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <p className="font-medium break-words">{displayName}</p>
                            {showEmail ? (
                              <p className="text-xs break-all text-muted-foreground">
                                {guardian.guardianEmail}
                              </p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <Badge variant="secondary">{guardian.relationship}</Badge>
                              <Badge variant={guardian.status === 'linked' ? 'success' : 'accent'}>
                                {guardian.status === 'linked'
                                  ? t('guardianStatusLinked')
                                  : t('guardianStatusPending')}
                              </Badge>
                            </div>
                            {guardian.status === 'pending' ? (
                              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                                {t('guardianPendingHelp')}
                              </p>
                            ) : null}
                          </div>
                          {canManageGuardians ? (
                            <form action={unlinkGuardianAction} className="sm:shrink-0">
                              <input type="hidden" name="memberId" value={member.id} />
                              <input type="hidden" name="guardianId" value={guardian.id} />
                              <SubmitButton
                                variant="ghost"
                                size="sm"
                                aria-label={gT('unlinkAria', { name: displayName })}
                                pendingChildren={gT('unlinking')}
                              >
                                {gT('unlink')}
                              </SubmitButton>
                            </form>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {canManageGuardians ? (
                  <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                    {gT('portalNotice')}
                  </p>
                ) : null}
              </SectionCard>
            ) : clubWide ? (
              <SectionCard
                title={t('guardedJuniorsTitle')}
                description={t('guardedJuniorsDescription')}
                icon={Users}
              >
                {guardedJuniors.length === 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {t('noGuardedJuniors')}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t('adultFamilyNote')}
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {guardedJuniors.map(({ member: junior, relationship }) => (
                      <li key={junior.id}>
                        <Link
                          href={`/members/${junior.id}`}
                          className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                        >
                          <span
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-primary"
                            aria-hidden="true"
                          >
                            {getInitials(junior.fullName)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {junior.fullName}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {relationship} · {junior.age}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            ) : (
              <SectionCard title={t('familyPortalTitle')} icon={Users}>
                <div className="space-y-3">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t('noGuardedJuniorsPortal')}
                  </p>
                  <Link
                    href="/profile"
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    {t('goToProfile')}
                  </Link>
                </div>
              </SectionCard>
            )}
          </div>

          {isJunior ? (
            <div className="space-y-6">
              {canManageGuardians ? (
                <>
                  <SectionCard
                    title={gT('linkExistingTitle')}
                    description={gT('linkExistingDescription')}
                    icon={Link2}
                  >
                    <LinkGuardianForm memberId={member.id} candidates={candidates} />
                  </SectionCard>
                  {canInviteMembers ? (
                    <SectionCard
                      title={gT('inviteTitle')}
                      description={gT('inviteDescription')}
                      icon={UserPlus}
                    >
                      <InviteGuardianForm memberId={member.id} />
                    </SectionCard>
                  ) : null}
                </>
              ) : (
                <Alert>
                  <Users className="size-4" aria-hidden="true" />
                  <AlertDescription>{gT('portalNotice')}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'billing' ? (
        canViewBilling ? (
          <MemberBillingTab ctx={ctx} memberId={member.id} />
        ) : (
          <SectionCard title={t('billingTitle')} icon={Wallet}>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t('billingRestricted')}
            </p>
          </SectionCard>
        )
      ) : null}

      {activeTab === 'bookings' ? (
        <SectionCard title={t('bookingsTitle')} icon={CalendarDays}>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t('bookingsPlaceholder')}
          </p>
        </SectionCard>
      ) : null}
    </div>
  );
}
