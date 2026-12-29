import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getMemberStatement } from '@/modules/finance/statements';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { PrintToolbar } from '@/components/documents/print-toolbar';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Documents');
  return { title: t('statementTitle') };
}

export default async function StatementPrintPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  const [t, tb, tp, { id }] = await Promise.all([
    getTranslations('Documents'),
    getTranslations('Billing'),
    getTranslations('Print'),
    params,
  ]);

  let statement;
  try {
    statement = await getMemberStatement(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={tp('statementNotFoundTitle')}
          description={tp('statementNotFoundDescription')}
          backHref="/profile"
          backLabel={t('backToProfile')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const clubWide = hasClubWideMemberScope(ctx);
  const { organization: org } = statement;
  const { locale, currency } = org;
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);
  const dateTime = (value: Date) => formatDateTimeInTimeZone(value, ctx.settings.timezone, locale);

  return (
    <div>
      <PrintToolbar
        backHref={clubWide ? `/members/${statement.member.id}?tab=billing` : '/profile'}
        backLabel={clubWide ? t('backToMember') : t('backToProfile')}
        pdfHref={`/api/documents/members/${statement.member.id}/statement`}
      />
      <article className="rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="text-lg font-bold break-words text-emerald-900">{org.name}</p>
            {org.address ? <p className="text-xs text-slate-600">{org.address}</p> : null}
            {org.contactPhone || org.contactEmail ? (
              <p className="text-xs break-words text-slate-600">
                {[org.contactPhone, org.contactEmail].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </div>
          <div className="sm:text-right">
            <p className="text-xl font-bold tracking-wide text-emerald-900 uppercase">
              {t('statementTitle')}
            </p>
            <p className="text-xs text-slate-600">
              {t('cutoff')}: {date(statement.asOfDate)}
            </p>
          </div>
        </header>

        <section className="py-5">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('memberLabel')}
          </p>
          <p className="mt-1 text-base font-semibold break-words">{statement.member.fullName}</p>
          <p className="text-xs break-words text-slate-600">
            {[
              statement.member.documentNumber
                ? `${t('documentLabel')}: ${statement.member.documentNumber}`
                : null,
              statement.member.email,
              statement.member.phone,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </section>

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('totalBilled')}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums">
              {money(statement.summary.totalBilledCents)}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('totalPaid')}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums">
              {money(statement.summary.totalPaidCents)}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('outstanding')}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-emerald-900">
              {money(statement.summary.outstandingCents)}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('creditLabel')}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums">
              {money(statement.summary.creditCents)}
            </p>
          </div>
        </section>

        <section className="mt-5 border-t border-slate-200 pt-4">
          <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('memberships')}
          </h2>
          {statement.subscriptions.length === 0 ? (
            <p className="text-sm text-slate-600">{t('noMemberships')}</p>
          ) : (
            <ul className="space-y-2">
              {statement.subscriptions.map((subscription) => (
                <li
                  key={subscription.id}
                  className="flex flex-col gap-0.5 rounded border border-slate-200 p-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-medium break-words">
                      {subscription.planName} · {money(subscription.priceCents)} /{' '}
                      {tb(`billingPeriod.${subscription.billingPeriod}`)}
                    </p>
                    <p className="text-xs text-slate-600">
                      {t('start')} {date(subscription.startDate)}
                      {subscription.endDate
                        ? ` · ${t('end')} ${date(subscription.endDate)}`
                        : ''} · {t('nextBilling')} {date(subscription.nextInvoiceDate)}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold">
                    {tb(`subscriptionStatus.${subscription.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-5 border-t border-slate-200 pt-4">
          <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('invoices')}
          </h2>
          {statement.invoices.length === 0 ? (
            <p className="text-sm text-slate-600">{t('noInvoices')}</p>
          ) : (
            <div className="overflow-hidden">
              <div className="hidden grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_minmax(0,1fr)_6rem_6rem] gap-2 border-b border-slate-200 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:grid">
                <span>{t('invoiceNumber')}</span>
                <span>{t('issued')}</span>
                <span>{t('due')}</span>
                <span>{t('status')}</span>
                <span className="text-right">{t('totalCol')}</span>
                <span className="text-right">{t('balanceCol')}</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {statement.invoices.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="grid grid-cols-1 gap-0.5 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_minmax(0,1fr)_6rem_6rem] sm:gap-2"
                  >
                    <span className="font-medium">{invoice.number}</span>
                    <span className="text-xs text-slate-600 sm:text-sm">
                      {date(invoice.issueDate)}
                    </span>
                    <span className="text-xs text-slate-600 sm:text-sm">
                      {date(invoice.dueDate)}
                    </span>
                    <span className="text-xs text-slate-600 sm:text-sm">
                      {tb(`invoiceStatus.${invoice.status}`)}
                    </span>
                    <span className="tabular-nums sm:text-right">{money(invoice.totalCents)}</span>
                    <span className="font-semibold tabular-nums sm:text-right">
                      {money(invoice.balanceCents)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="mt-5 border-t border-slate-200 pt-4">
          <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('paymentsTitle')}
          </h2>
          {statement.payments.length === 0 ? (
            <p className="text-sm text-slate-600">{t('noPayments')}</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {statement.payments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <span className="min-w-0 text-xs break-words text-slate-700 sm:text-sm">
                    {payment.receiptNumber ?? t('pendingReceipt')} ·{' '}
                    {tb(`paymentMethod.${payment.method}`)} ·{' '}
                    {tb(`paymentStatus.${payment.status}`)} ·{' '}
                    {dateTime(payment.paidAt ?? payment.createdAt)}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {money(payment.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="mt-6 border-t border-slate-200 pt-4 text-[11px] text-slate-500">
          <p>{t('generatedNote', { date: dateTime(statement.generatedAt) })}</p>
          <p className="mt-1 print:hidden">{t('printHint')}</p>
        </footer>
      </article>
    </div>
  );
}
