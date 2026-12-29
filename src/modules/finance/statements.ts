import { and, desc, eq } from 'drizzle-orm';
import { members, membershipPlans, subscriptions } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { isUuid } from '@/lib/validation';
import type { BillingActor } from '@/modules/memberships/access';
import { getBillingPeriodLabel } from '@/modules/memberships/schedule';
import { formatDateOnly } from '@/lib/format';
import {
  canReadAllBilling,
  getInvoice,
  listMemberInvoices,
  todayIn,
  type Invoice,
  type InvoiceView,
} from './invoices';
import {
  getMemberAccountSummary,
  getMemberCreditCents,
  getPayment,
  listMemberPayments,
  type Payment,
  type PaymentView,
} from './payments';
import { resolveOwnScopeMemberIds } from './shared';

export interface StatementOrganization {
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  locale: string;
  currency: string;
}

export function statementOrganization(ctx: BillingActor): StatementOrganization {
  return {
    name: ctx.organization.name,
    contactEmail: ctx.settings.contactEmail,
    contactPhone: ctx.settings.contactPhone,
    address: ctx.settings.address,
    locale: ctx.settings.locale,
    currency: ctx.settings.currency || 'COP',
  };
}

export interface StatementSubscription {
  id: string;
  planName: string;
  priceCents: number;
  billingPeriod: 'monthly' | 'annual';
  periodLabel: string;
  startDate: string;
  endDate: string | null;
  status: string;
  nextInvoiceDate: string;
}

export interface MemberStatementData {
  organization: StatementOrganization;
  asOfDate: string;
  generatedAt: Date;
  member: {
    id: string;
    firstName: string;
    lastName: string;
    fullName: string;
    documentNumber: string | null;
    email: string | null;
    phone: string | null;
  };
  subscriptions: StatementSubscription[];
  invoices: Invoice[];
  payments: Payment[];
  summary: {
    outstandingCents: number;
    creditCents: number;
    balanceCents: number;
    totalBilledCents: number;
    totalPaidCents: number;
  };
}

/**
 * Statement access: club-wide staff need `invoices:view` + `members:view_billing`;
 * members/guardians can read their own scope (self + linked juniors) with
 * `invoices:view`. Out-of-scope members are reported as not found.
 */
export async function assertStatementAccess(
  ctx: BillingActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<typeof members.$inferSelect> {
  if (!ctx.permissions.includes('invoices:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invoices:view' },
    });
  }
  if (canReadAllBilling(ctx) && !ctx.permissions.includes('members:view_billing')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'members:view_billing' },
    });
  }
  const notFoundMessage = 'No se encontró el miembro solicitado.';
  if (!isUuid(memberId)) throw new NotFoundError(notFoundMessage);
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
    .limit(1);
  if (!member) throw new NotFoundError(notFoundMessage);

  if (!canReadAllBilling(ctx)) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(memberId)) throw new NotFoundError(notFoundMessage);
  }
  return member;
}

export async function getMemberStatement(
  ctx: BillingActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<MemberStatementData> {
  const member = await assertStatementAccess(ctx, memberId, executor);

  const [subscriptionRows, invoiceRows, paymentRows, summary] = await Promise.all([
    executor
      .select({ subscription: subscriptions, plan: membershipPlans })
      .from(subscriptions)
      .innerJoin(
        membershipPlans,
        and(
          eq(membershipPlans.id, subscriptions.planId),
          eq(membershipPlans.organizationId, subscriptions.organizationId),
        ),
      )
      .where(
        and(
          eq(subscriptions.organizationId, ctx.organizationId),
          eq(subscriptions.memberId, memberId),
        ),
      )
      .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id)),
    listMemberInvoices(ctx, memberId, {}, executor),
    listMemberPayments(ctx, memberId, executor),
    getMemberAccountSummary(executor, ctx.organizationId, memberId),
  ]);

  const totalBilledCents = invoiceRows
    .filter((invoice) => invoice.status !== 'void' && invoice.status !== 'draft')
    .reduce((total, invoice) => total + invoice.totalCents, 0);
  const totalPaidCents = paymentRows
    .filter((payment) => payment.status === 'confirmed')
    .reduce((total, payment) => total + payment.amountCents, 0);

  return {
    organization: statementOrganization(ctx),
    asOfDate: todayIn(ctx),
    generatedAt: new Date(),
    member: {
      id: member.id,
      firstName: member.firstName,
      lastName: member.lastName,
      fullName: `${member.firstName} ${member.lastName}`.trim(),
      documentNumber: member.documentNumber,
      email: member.email,
      phone: member.phone,
    },
    subscriptions: subscriptionRows.map(({ subscription, plan }) => ({
      id: subscription.id,
      planName: plan.name,
      priceCents: plan.priceCents,
      billingPeriod: plan.billingPeriod,
      periodLabel: getBillingPeriodLabel(plan.billingPeriod),
      startDate: subscription.startDate,
      endDate: subscription.endDate,
      status: subscription.status,
      nextInvoiceDate: subscription.nextInvoiceDate,
    })),
    invoices: invoiceRows,
    payments: paymentRows,
    summary: {
      outstandingCents: summary.outstandingCents,
      creditCents: summary.creditCents,
      balanceCents: summary.balanceCents,
      totalBilledCents,
      totalPaidCents,
    },
  };
}

export async function getInvoiceDocument(
  ctx: BillingActor,
  invoiceId: string,
  executor: DbExecutor = getDb(),
): Promise<{ organization: StatementOrganization; invoice: InvoiceView }> {
  const invoice = await getInvoice(ctx, invoiceId, executor);
  return { organization: statementOrganization(ctx), invoice };
}

export async function getReceiptDocument(
  ctx: BillingActor,
  paymentId: string,
  executor: DbExecutor = getDb(),
): Promise<{ organization: StatementOrganization; payment: PaymentView }> {
  const payment = await getPayment(ctx, paymentId, executor);
  return { organization: statementOrganization(ctx), payment };
}

/** Presentation helpers shared by HTML and PDF templates. */
export function formatStatementDate(date: string, locale: string): string {
  return formatDateOnly(date, locale);
}

export { getMemberCreditCents };
