import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getReceiptDocument } from '@/modules/finance/statements';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { PrintToolbar } from '@/components/documents/print-toolbar';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Documents');
  return { title: t('receiptTitle') };
}

export default async function ReceiptPrintPage({ params }: { params: Promise<{ id: string }> }) {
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

  let document;
  try {
    document = await getReceiptDocument(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={tp('receiptNotFoundTitle')}
          description={tp('receiptNotFoundDescription')}
          backHref="/payments"
          backLabel={t('backToPayments')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { organization: org, payment: view } = document;
  const { locale, currency } = org;
  const payment = view.payment;
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const dateTime = (value: Date) => formatDateTimeInTimeZone(value, ctx.settings.timezone, locale);
  const backHref = payment.invoiceId ? `/invoices/${payment.invoiceId}` : '/payments';
  const backLabel = payment.invoiceId ? t('backToInvoice') : t('backToPayments');

  return (
    <div>
      <PrintToolbar
        backHref={backHref}
        backLabel={backLabel}
        pdfHref={`/api/documents/payments/${payment.id}/receipt`}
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
              {t('receiptTitle')}
            </p>
            <p className="text-sm font-semibold">{payment.receiptNumber ?? t('pendingReceipt')}</p>
            <p className="text-xs text-slate-600">
              {t('statusLabel')}: {tb(`paymentStatus.${payment.status}`)}
            </p>
          </div>
        </header>

        <section className="py-5">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('receivedFrom')}
          </p>
          <p className="mt-1 text-base font-semibold break-words">{view.member.fullName}</p>
          {view.member.documentNumber ? (
            <p className="text-xs text-slate-600">
              {t('documentLabel')}: {view.member.documentNumber}
            </p>
          ) : null}
        </section>

        <section className="rounded-lg bg-slate-50 p-4">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {t('amountReceived')}
          </p>
          <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-900">
            {money(payment.amountCents)}
          </p>
        </section>

        <dl className="mt-5 grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
            <dt className="text-slate-600">{t('receiptNumber')}</dt>
            <dd className="font-medium">{payment.receiptNumber ?? t('pendingReceipt')}</dd>
          </div>
          <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
            <dt className="text-slate-600">{t('method')}</dt>
            <dd className="font-medium">{tb(`paymentMethod.${payment.method}`)}</dd>
          </div>
          <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
            <dt className="text-slate-600">{t('paidAt')}</dt>
            <dd className="font-medium">{payment.paidAt ? dateTime(payment.paidAt) : '—'}</dd>
          </div>
          {view.invoiceNumber ? (
            <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
              <dt className="text-slate-600">{t('invoiceTitle')}</dt>
              <dd className="font-medium">{view.invoiceNumber}</dd>
            </div>
          ) : null}
          {payment.reference ? (
            <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
              <dt className="text-slate-600">{t('reference')}</dt>
              <dd className="font-medium break-all">{payment.reference}</dd>
            </div>
          ) : null}
          {view.receivedByName ? (
            <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
              <dt className="text-slate-600">{t('recordedBy')}</dt>
              <dd className="font-medium">{view.receivedByName}</dd>
            </div>
          ) : null}
          {view.confirmedByName ? (
            <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5">
              <dt className="text-slate-600">{t('confirmedBy')}</dt>
              <dd className="font-medium">{view.confirmedByName}</dd>
            </div>
          ) : null}
          {payment.notes ? (
            <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 sm:col-span-2">
              <dt className="shrink-0 text-slate-600">{t('notes')}</dt>
              <dd className="text-right font-medium break-words">{payment.notes}</dd>
            </div>
          ) : null}
        </dl>

        {view.allocations.length > 0 ? (
          <section className="mt-5">
            <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('allocations')}
            </h2>
            <ul className="space-y-1.5 text-sm">
              {view.allocations.map((allocation) => (
                <li key={allocation.invoiceId} className="flex justify-between gap-4">
                  <span>
                    {t('invoiceTitle')} {allocation.invoiceNumber}
                  </span>
                  <span className="font-medium tabular-nums">{money(allocation.amountCents)}</span>
                </li>
              ))}
            </ul>
            {view.creditCents > 0 ? (
              <p className="mt-2 text-sm text-slate-700">
                {t('credit')}: <span className="font-semibold">{money(view.creditCents)}</span>
              </p>
            ) : null}
          </section>
        ) : payment.status === 'confirmed' ? (
          <p className="mt-5 text-sm text-slate-700">{t('creditOnlyNotice')}</p>
        ) : null}

        {payment.status === 'pending' ? (
          <p className="mt-5 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {t('pendingNotice')}
          </p>
        ) : null}
        {payment.status === 'void' ? (
          <p className="mt-5 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            {t('voidNotice')}
            {payment.voidReason ? ` (${payment.voidReason})` : ''}
          </p>
        ) : null}

        <footer className="mt-6 border-t border-slate-200 pt-4 text-[11px] text-slate-500">
          <p>{t('generatedNote', { date: dateTime(new Date()) })}</p>
          <p className="mt-1 print:hidden">{t('printHint')}</p>
        </footer>
      </article>
    </div>
  );
}
