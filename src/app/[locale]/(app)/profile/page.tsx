import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ChevronRight, CreditCard, FileText, IdCard, Landmark, Users, Wallet } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatDateOnly, getInitials } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getMemberScope, hasClubWideMemberScope, toMemberView } from '@/modules/members/service';
import { listSubscriptions } from '@/modules/memberships/subscriptions';
import { listInvoices } from '@/modules/finance/invoices';
import { getMemberAccountSummary, listPayments } from '@/modules/finance/payments';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import {
  InvoiceStatusBadge,
  PaymentStatusBadge,
  SubscriptionStatusBadge,
} from '@/components/billing/status-badges';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Portal');
  return { title: t('metaTitle') };
}

export default async function ProfilePage() {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const [t, membersT, tb] = await Promise.all([
    getTranslations('Portal'),
    getTranslations('Members'),
    getTranslations('Billing'),
  ]);
  const scope = await getMemberScope(ctx);
  const self = scope.self ? toMemberView(ctx, scope.self) : null;
  const juniors = scope.juniors.map(({ member, relationship }) => ({
    view: toMemberView(ctx, member),
    relationship,
  }));
  const hasAnything = self !== null || juniors.length > 0;
  const clubWide = hasClubWideMemberScope(ctx);
  const showPortalBilling = hasAnything && !clubWide && ctx.permissions.includes('invoices:view');

  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);

  const subscriptions = showPortalBilling ? (await listSubscriptions(ctx)).items : [];
  const invoicesResult = showPortalBilling
    ? await listInvoices(ctx, {}, { pageSize: 5 })
    : { items: [], total: 0, page: 1, pageSize: 5 };
  const paymentsResult = showPortalBilling
    ? await listPayments(ctx, {}, { pageSize: 5 })
    : { items: [], total: 0, page: 1, pageSize: 5 };

  const scopeMembers = [
    ...(scope.self ? [{ member: scope.self, isSelf: true }] : []),
    ...scope.juniors.map(({ member }) => ({ member, isSelf: false })),
  ];
  const summaries = showPortalBilling
    ? await Promise.all(
        scopeMembers.map(async (entry) => ({
          ...entry,
          name: `${entry.member.firstName} ${entry.member.lastName}`.trim(),
          summary: await getMemberAccountSummary(getDb(), ctx.organizationId, entry.member.id),
        })),
      )
    : [];
  const totalOutstanding = summaries.reduce((sum, item) => sum + item.summary.outstandingCents, 0);
  const totalCredit = summaries.reduce((sum, item) => sum + item.summary.creditCents, 0);
  const netBalance = totalOutstanding - totalCredit;

  const categoryLabel = (category: 'adult' | 'junior') =>
    category === 'adult' ? membersT('categoryAdult') : membersT('categoryJunior');
  const statusLabel = (status: 'active' | 'inactive') =>
    status === 'active' ? membersT('statusActive') : membersT('statusInactive');

  return (
    <div className="space-y-6 lg:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </header>

      {!hasAnything ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
              <IdCard className="size-6" aria-hidden="true" />
            </span>
            <p className="text-base font-semibold">{t('noProfileTitle')}</p>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t('noProfileDescription')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {self ? (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <IdCard className="size-4" aria-hidden="true" />
                  </span>
                  {t('myProfileTitle')}
                </CardTitle>
                <CardDescription>{t('myProfileDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex items-center gap-4">
                  <span
                    className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary text-base font-semibold text-primary-foreground"
                    aria-hidden="true"
                  >
                    {getInitials(self.fullName)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold">{self.fullName}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge variant={self.category === 'junior' ? 'accent' : 'secondary'}>
                        {categoryLabel(self.category)} · {self.age}
                      </Badge>
                      <Badge variant={self.status === 'active' ? 'success' : 'outline'}>
                        {statusLabel(self.status)}
                      </Badge>
                    </div>
                  </div>
                </div>
                <dl className="space-y-3">
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('birthDateLabel')}</dt>
                    <dd className="text-sm font-medium">{date(self.birthDate)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('emailLabel')}</dt>
                    <dd className="text-sm font-medium break-all">{self.email ?? '—'}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <dt className="text-sm text-muted-foreground">{t('phoneLabel')}</dt>
                    <dd className="text-sm font-medium">{self.phone ?? '—'}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-3">
                  <Link href={`/members/${self.id}`} className={buttonVariants({ size: 'sm' })}>
                    {t('viewMyProfile')}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Link>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t('contactClub')}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Users className="size-4" aria-hidden="true" />
                </span>
                {t('familyTitle')}
              </CardTitle>
              <CardDescription>{t('familyDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              {juniors.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted-foreground">{t('noFamily')}</p>
              ) : (
                <ul className="space-y-3">
                  {juniors.map(({ view, relationship }) => (
                    <li key={view.id}>
                      <Link
                        href={`/members/${view.id}`}
                        className="group flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-3.5 transition-colors hover:border-primary/30 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                      >
                        <span
                          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-primary"
                          aria-hidden="true"
                        >
                          {getInitials(view.fullName)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{view.fullName}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {t('guardianRelationship', { relationship })}
                          </span>
                          <span className="mt-1.5 flex flex-wrap gap-1.5">
                            <Badge variant={view.category === 'junior' ? 'accent' : 'secondary'}>
                              {categoryLabel(view.category)} · {view.age}
                            </Badge>
                            <Badge variant={view.status === 'active' ? 'success' : 'outline'}>
                              {statusLabel(view.status)}
                            </Badge>
                          </span>
                        </span>
                        <ChevronRight
                          className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {showPortalBilling ? (
        <>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <CreditCard className="size-4" aria-hidden="true" />
                  </span>
                  {t('membershipTitle')}
                </CardTitle>
                <CardDescription>{t('membershipDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                {subscriptions.length === 0 ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t('noMembership')}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {subscriptions.map((subscription) => (
                      <li
                        key={subscription.id}
                        className="min-w-0 space-y-2 rounded-xl border border-border bg-muted/30 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium break-words">
                              {subscription.plan?.name ?? tb('plan')}
                            </p>
                            {subscription.memberName ? (
                              <p className="text-xs text-muted-foreground">
                                {t('memberLabel')}: {subscription.memberName}
                              </p>
                            ) : null}
                          </div>
                          <SubscriptionStatusBadge status={subscription.status} />
                        </div>
                        {subscription.plan ? (
                          <p className="text-sm">
                            {money(subscription.plan.priceCents)} ·{' '}
                            {tb(`billingPeriod.${subscription.plan.billingPeriod}`)}
                          </p>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {t('nextBilling')}: {date(subscription.nextInvoiceDate)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <Wallet className="size-4" aria-hidden="true" />
                  </span>
                  {t('balanceTitle')}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
                    <dt className="text-xs text-muted-foreground">{t('currentBalance')}</dt>
                    <dd className="mt-1 text-lg font-semibold tabular-nums">
                      {money(totalOutstanding)}
                    </dd>
                  </div>
                  <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
                    <dt className="text-xs text-muted-foreground">{t('creditBalance')}</dt>
                    <dd className="mt-1 text-lg font-semibold text-primary tabular-nums">
                      {money(totalCredit)}
                    </dd>
                  </div>
                </dl>
                {netBalance < 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('creditBalance')}: {money(Math.abs(netBalance))}
                  </p>
                ) : null}
                <ul className="space-y-2">
                  {summaries.map((item) => (
                    <li
                      key={item.member.id}
                      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-words">{item.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('currentBalance')}: {money(item.summary.outstandingCents)}
                          {item.summary.creditCents > 0
                            ? ` · ${t('creditBalance')}: ${money(item.summary.creditCents)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <Link
                          href={`/members/${item.member.id}/statement`}
                          className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        >
                          <FileText className="size-4" aria-hidden="true" />
                          {t('statement')}
                        </Link>
                        <a
                          href={`/api/documents/members/${item.member.id}/statement`}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                        >
                          PDF
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    <CreditCard className="size-4" aria-hidden="true" />
                    {t('payOnline')}
                  </button>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t('payOnlineSoon')}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card className="min-w-0">
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <CardTitle className="flex items-center gap-2">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                      <FileText className="size-4" aria-hidden="true" />
                    </span>
                    {t('invoicesTitle')}
                  </CardTitle>
                  <Link
                    href="/invoices"
                    className="shrink-0 text-sm text-primary underline-offset-4 hover:underline"
                  >
                    {t('viewAll')}
                  </Link>
                </div>
              </CardHeader>
              <CardContent>
                {invoicesResult.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noInvoices')}</p>
                ) : (
                  <ul className="space-y-2">
                    {invoicesResult.items.map((invoice) => (
                      <li key={invoice.id}>
                        <Link
                          href={`/invoices/${invoice.id}`}
                          className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-medium">{invoice.number}</p>
                            <p className="text-xs text-muted-foreground">
                              {invoice.memberName} · {date(invoice.issueDate)}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold tabular-nums">
                              {money(invoice.totalCents)}
                            </span>
                            <InvoiceStatusBadge status={invoice.status} />
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="min-w-0">
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <CardTitle className="flex items-center gap-2">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                      <Landmark className="size-4" aria-hidden="true" />
                    </span>
                    {t('paymentsTitle')}
                  </CardTitle>
                  <Link
                    href="/payments"
                    className="shrink-0 text-sm text-primary underline-offset-4 hover:underline"
                  >
                    {t('viewAll')}
                  </Link>
                </div>
              </CardHeader>
              <CardContent>
                {paymentsResult.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noPayments')}</p>
                ) : (
                  <ul className="space-y-2">
                    {paymentsResult.items.map((payment) => (
                      <li
                        key={payment.id}
                        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium break-words">
                            {payment.receiptNumber ?? tb('paymentStatus.pending')}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {payment.memberName} · {tb(`paymentMethod.${payment.method}`)} ·{' '}
                            {formatDateTimeInTimeZone(
                              payment.paidAt ?? payment.createdAt,
                              timezone,
                              locale,
                            )}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold tabular-nums">
                            {money(payment.amountCents)}
                          </span>
                          <PaymentStatusBadge status={payment.status} />
                          {payment.receiptNumber ? (
                            <Link
                              href={`/payments/${payment.id}/receipt`}
                              className={buttonVariants({ variant: 'outline', size: 'sm' })}
                            >
                              {t('viewReceipt')}
                            </Link>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Alert>
            <AlertDescription>{t('payOnlineSoon')}</AlertDescription>
          </Alert>
        </>
      ) : null}
    </div>
  );
}
