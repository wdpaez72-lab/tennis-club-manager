import { getTranslations } from 'next-intl/server';
import { CalendarClock, FileText, Landmark, ReceiptText, Wallet } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import type { OrgContext } from '@/modules/organizations/context';
import type { Permission } from '@/modules/auth/permissions';
import { listPlans } from '@/modules/memberships/plans';
import {
  listMemberSubscriptions,
  type SubscriptionView,
} from '@/modules/memberships/subscriptions';
import { listDiscounts } from '@/modules/memberships/discounts';
import { listCharges } from '@/modules/finance/charges';
import { listMemberInvoices } from '@/modules/finance/invoices';
import { getMemberAccountSummary, listMemberPayments } from '@/modules/finance/payments';
import { removeDiscountAction } from '@/modules/memberships/actions';
import { cancelChargeAction } from '@/modules/finance/actions';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SubmitButton } from '@/components/ui/submit-button';
import {
  ChargeStatusBadge,
  InvoiceStatusBadge,
  PaymentStatusBadge,
  SubscriptionStatusBadge,
} from '@/components/billing/status-badges';
import {
  AssignSubscriptionForm,
  AttachDiscountForm,
  BillOpenChargesButton,
  ChargeForm,
  EditSubscriptionForm,
} from '@/components/billing/member-billing-forms';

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
    <Card className="min-w-0">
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

/**
 * Member billing tab (Phase 2): account summary, subscriptions with discounts,
 * charges (manual + open), invoices and statement links. Server component; data
 * is loaded per permission so the tab works for finance, admin, club manager
 * and any staff role holding `members:view_billing`.
 */
export async function MemberBillingTab({ ctx, memberId }: { ctx: OrgContext; memberId: string }) {
  const [tmb, ts, tc, ti, tb] = await Promise.all([
    getTranslations('MemberBilling'),
    getTranslations('Subscriptions'),
    getTranslations('Charges'),
    getTranslations('Invoices'),
    getTranslations('Billing'),
  ]);
  const { locale, currency: rawCurrency, timezone } = ctx.settings;
  const currency = rawCurrency || 'COP';
  const clubWide = hasClubWideMemberScope(ctx);
  const can = (permission: Permission) => clubWide && ctx.permissions.includes(permission);
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);

  const today = getDateKeyInTimeZone(new Date(), timezone);

  const canViewSubscriptions = ctx.permissions.includes('subscriptions:view');
  const canAssign = can('subscriptions:assign');
  const canManageSubscriptions = can('subscriptions:manage');
  const canManageDiscounts = can('discounts:manage');
  const canViewCharges = can('charges:view');
  const canManageCharges = can('charges:manage');
  const canViewInvoices = ctx.permissions.includes('invoices:view');
  const canManageInvoices = can('invoices:manage');

  const [summary, subscriptions, activePlans, discountCatalog, chargePage, invoices, payments] =
    await Promise.all([
      getMemberAccountSummary(getDb(), ctx.organizationId, memberId),
      canViewSubscriptions ? listMemberSubscriptions(ctx, memberId) : Promise.resolve([]),
      canAssign || canManageSubscriptions
        ? listPlans(ctx, { status: 'active' }, { pageSize: 100 }).then((page) => page.items)
        : Promise.resolve([]),
      canManageDiscounts
        ? listDiscounts(
            ctx,
            { status: 'active', scope: 'membership_plan' },
            { pageSize: 100 },
          ).then((page) => page.items)
        : Promise.resolve([]),
      canViewCharges
        ? listCharges(ctx, { memberId }, { pageSize: 100 })
        : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
      canViewInvoices
        ? listMemberInvoices(ctx, memberId, { includeDrafts: canManageInvoices })
        : Promise.resolve([]),
      canViewInvoices && clubWide ? listMemberPayments(ctx, memberId) : Promise.resolve([]),
    ]);

  const periodLabel = (period: 'monthly' | 'annual') => tb(`billingPeriod.${period}`);
  const planOptionLabel = (plan: {
    name: string;
    priceCents: number;
    billingPeriod: 'monthly' | 'annual';
  }) => `${plan.name} · ${money(plan.priceCents)} / ${periodLabel(plan.billingPeriod)}`;

  const planOptions = activePlans.map((plan) => ({ id: plan.id, label: planOptionLabel(plan) }));
  const charges = chargePage.items;
  const openCharges = charges.filter((charge) => charge.status === 'open');
  const openTotal = openCharges.reduce(
    (total, charge) => total + charge.amountCents - charge.discountCents,
    0,
  );
  const showStatement =
    canViewInvoices && ctx.permissions.includes('members:view_billing') && clubWide;

  function discountLabel(discount: { name: string; type: 'percentage' | 'fixed'; value: number }) {
    const amount =
      discount.type === 'percentage'
        ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(discount.value / 100)} %`
        : money(discount.value);
    return `${discount.name} (${amount})`;
  }

  function availableDiscounts(subscription: SubscriptionView) {
    const applied = new Set(subscription.discounts.map((item) => item.discountId));
    return discountCatalog
      .filter(
        (discount) =>
          !applied.has(discount.id) &&
          (discount.planId === null || discount.planId === subscription.planId),
      )
      .map((discount) => ({ id: discount.id, label: discountLabel(discount) }));
  }

  function editPlanOptions(subscription: SubscriptionView) {
    if (!subscription.plan) return planOptions;
    if (planOptions.some((option) => option.id === subscription.planId)) return planOptions;
    return [...planOptions, { id: subscription.planId, label: subscription.plan.name }];
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* Account summary */}
      <SectionCard title={tmb('summaryTitle')} icon={Wallet}>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
            <dt className="text-xs text-muted-foreground">{tmb('outstanding')}</dt>
            <dd className="mt-1 text-lg font-semibold break-words tabular-nums">
              {money(summary.outstandingCents)}
            </dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
            <dt className="text-xs text-muted-foreground">{tmb('credit')}</dt>
            <dd className="mt-1 text-lg font-semibold break-words text-primary tabular-nums">
              {money(summary.creditCents)}
            </dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted/30 p-3.5">
            <dt className="text-xs text-muted-foreground">{tmb('netBalance')}</dt>
            <dd className="mt-1 text-lg font-semibold break-words tabular-nums">
              {summary.balanceCents < 0
                ? `- ${money(Math.abs(summary.balanceCents))}`
                : money(summary.balanceCents)}
            </dd>
          </div>
        </dl>
        {showStatement ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href={`/members/${memberId}/statement`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <FileText className="size-4" aria-hidden="true" />
              {tmb('viewStatement')}
            </Link>
            <a
              href={`/api/documents/members/${memberId}/statement`}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              {tmb('statementPdf')}
            </a>
          </div>
        ) : null}
      </SectionCard>

      {canViewSubscriptions ? (
        <SectionCard
          title={ts('sectionTitle')}
          description={ts('sectionDescription')}
          icon={CalendarClock}
        >
          <div className="space-y-4">
            {subscriptions.length === 0 ? (
              <p className="text-sm leading-relaxed text-muted-foreground">{ts('none')}</p>
            ) : (
              <ul className="space-y-4">
                {subscriptions.map((subscription) => {
                  const discounts = subscription.discounts;
                  return (
                    <li
                      key={subscription.id}
                      className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1.5">
                          <p className="font-semibold break-words">
                            {subscription.plan?.name ?? ts('planUnavailable')}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {subscription.plan
                              ? `${money(subscription.plan.priceCents)} · ${periodLabel(subscription.plan.billingPeriod)}`
                              : '—'}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <SubscriptionStatusBadge status={subscription.status} />
                            <Badge variant="outline">
                              {ts('nextDateValue', { date: date(subscription.nextInvoiceDate) })}
                            </Badge>
                            <Badge variant="outline">
                              {ts('billingDayValue', { day: subscription.billingDay })}
                            </Badge>
                          </div>
                          <p className="pt-1 text-xs text-muted-foreground">
                            {ts('startValue', { date: date(subscription.startDate) })}
                            {subscription.endDate
                              ? ` · ${ts('endValue', { date: date(subscription.endDate) })}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="min-w-0 space-y-2 rounded-lg bg-muted/30 p-3">
                        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                          {ts('discountsTitle')}
                        </p>
                        {discounts.length === 0 ? (
                          <p className="text-sm text-muted-foreground">{ts('noDiscounts')}</p>
                        ) : (
                          <ul className="space-y-2">
                            {discounts.map((discount) => (
                              <li
                                key={discount.discountId}
                                className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <span className="min-w-0 text-sm break-words">
                                  {discount.name}{' '}
                                  <span className="text-muted-foreground">
                                    ({discountLabel(discount)})
                                  </span>
                                </span>
                                {canManageDiscounts ? (
                                  <form action={removeDiscountAction} className="shrink-0">
                                    <input
                                      type="hidden"
                                      name="subscriptionId"
                                      value={subscription.id}
                                    />
                                    <input
                                      type="hidden"
                                      name="discountId"
                                      value={discount.discountId}
                                    />
                                    <input type="hidden" name="memberId" value={memberId} />
                                    <SubmitButton
                                      variant="ghost"
                                      size="sm"
                                      pendingChildren={ts('removing')}
                                    >
                                      {ts('removeDiscount')}
                                    </SubmitButton>
                                  </form>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                        {canManageDiscounts ? (
                          <AttachDiscountForm
                            subscriptionId={subscription.id}
                            memberId={memberId}
                            options={availableDiscounts(subscription)}
                          />
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {ts('noDiscountPermission')}
                          </p>
                        )}
                      </div>

                      {canManageSubscriptions ? (
                        <details className="group rounded-lg border border-border p-3">
                          <summary className="cursor-pointer text-sm font-medium select-none">
                            {ts('editTitle')}
                          </summary>
                          <div className="pt-4">
                            <EditSubscriptionForm
                              subscription={{
                                id: subscription.id,
                                planId: subscription.planId,
                                startDate: subscription.startDate,
                                endDate: subscription.endDate,
                                billingDay: subscription.billingDay,
                                status: subscription.status,
                                nextInvoiceDate: subscription.nextInvoiceDate,
                              }}
                              memberId={memberId}
                              plans={editPlanOptions(subscription)}
                            />
                          </div>
                        </details>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            {canAssign ? (
              <div className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-4">
                <div className="space-y-1">
                  <p className="font-medium">{ts('assignTitle')}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {ts('assignDescription')}
                  </p>
                </div>
                <AssignSubscriptionForm
                  memberId={memberId}
                  plans={planOptions}
                  defaultStartDate={today}
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{ts('noAssignPermission')}</p>
            )}
          </div>
        </SectionCard>
      ) : null}

      {canViewCharges ? (
        <SectionCard
          title={tc('sectionTitle')}
          description={tc('sectionDescription')}
          icon={ReceiptText}
        >
          <div className="space-y-5">
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <h3 className="text-sm font-semibold">{tc('openTitle')}</h3>
                {openCharges.length > 0 ? (
                  <p className="text-sm font-medium">
                    {tc('totalPending', { amount: money(openTotal) })}
                  </p>
                ) : null}
              </div>
              {openCharges.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tc('noOpen')}</p>
              ) : (
                <ul className="space-y-2">
                  {openCharges.map((charge) => (
                    <li
                      key={charge.id}
                      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium break-words">{charge.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {tb(`chargeType.${charge.type}`)} · {date(charge.dueDate)} ·{' '}
                          {money(charge.amountCents - charge.discountCents)}
                          {charge.discountCents > 0
                            ? ` (${tc('columns.discount')}: ${money(charge.discountCents)})`
                            : ''}
                        </p>
                      </div>
                      {canManageCharges ? (
                        <form action={cancelChargeAction} className="shrink-0">
                          <input type="hidden" name="chargeId" value={charge.id} />
                          <input type="hidden" name="memberId" value={memberId} />
                          <SubmitButton
                            variant="ghost"
                            size="sm"
                            pendingChildren={tc('cancelling')}
                            aria-label={tc('cancelAria', { description: charge.description })}
                          >
                            {tc('cancel')}
                          </SubmitButton>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {openCharges.length > 0 && canManageInvoices ? (
                <BillOpenChargesButton memberId={memberId} />
              ) : !canManageInvoices ? (
                <p className="text-xs text-muted-foreground">{tc('noBillPermission')}</p>
              ) : null}
            </div>

            {canManageCharges ? (
              <div className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-4">
                <div className="space-y-1">
                  <p className="font-medium">{tc('manualTitle')}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {tc('manualDescription')}
                  </p>
                </div>
                <ChargeForm memberId={memberId} defaultDueDate={today} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{tc('noManagePermission')}</p>
            )}

            {charges.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">{tc('historyTitle')}</h3>
                <ul className="space-y-2">
                  {charges.map((charge) => (
                    <li
                      key={charge.id}
                      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm break-words">{charge.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {tb(`chargeType.${charge.type}`)} · {date(charge.dueDate)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <span className="text-sm font-medium tabular-nums">
                          {money(charge.amountCents - charge.discountCents)}
                        </span>
                        <ChargeStatusBadge status={charge.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {canViewInvoices ? (
        <SectionCard title={tmb('invoicesTitle')} icon={FileText}>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tmb('noInvoices')}</p>
          ) : (
            <ul className="space-y-2">
              {invoices.map((invoice) => (
                <li key={invoice.id}>
                  <Link
                    href={`/invoices/${invoice.id}`}
                    className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium">{invoice.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {ti('columns.issueDate')}: {date(invoice.issueDate)} ·{' '}
                        {ti('columns.dueDate')}: {date(invoice.dueDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <span className="text-sm font-medium tabular-nums">
                        {money(invoice.totalCents)}
                      </span>
                      <InvoiceStatusBadge status={invoice.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canViewInvoices ? (
            <div className="mt-4">
              <Link
                href={`/invoices?memberId=${memberId}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                {tmb('viewAllInvoices')}
              </Link>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {canViewInvoices && clubWide ? (
        <SectionCard title={tmb('paymentsTitle')} icon={Landmark}>
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tmb('noPayments')}</p>
          ) : (
            <ul className="space-y-2">
              {payments.slice(0, 5).map((payment) => (
                <li
                  key={payment.id}
                  className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">
                      {payment.receiptNumber ?? tb('paymentStatus.pending')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tb(`paymentMethod.${payment.method}`)}
                      {payment.paidAt
                        ? ` · ${new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: 'medium' }).format(payment.paidAt)}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span className="text-sm font-medium tabular-nums">
                      {money(payment.amountCents)}
                    </span>
                    <PaymentStatusBadge status={payment.status} />
                    {payment.receiptNumber ? (
                      <Link
                        href={`/payments/${payment.id}/receipt`}
                        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                      >
                        {tmb('receipt')}
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4">
            <Link
              href={`/payments?memberId=${memberId}`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {tmb('viewAllPayments')}
            </Link>
          </div>
        </SectionCard>
      ) : null}

      {!clubWide ? <p className="text-sm text-muted-foreground">{tmb('restricted')}</p> : null}
    </div>
  );
}
