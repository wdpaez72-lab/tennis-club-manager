import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { formatDateOnly } from '@/lib/format';
import { formatDateTimeInTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { getInvoiceDocument } from '@/modules/finance/statements';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NotFoundCard } from '@/components/layout/not-found-card';
import { PrintToolbar } from '@/components/documents/print-toolbar';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Documents');
  return { title: t('invoiceTitle') };
}

export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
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
    document = await getInvoiceDocument(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <NotFoundCard
          title={tp('invoiceNotFoundTitle')}
          description={tp('invoiceNotFoundDescription')}
          backHref="/invoices"
          backLabel={t('backToInvoices')}
        />
      );
    }
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }

  const { organization: org, invoice } = document;
  const { locale, currency } = org;
  const money = (cents: number) => formatMoney(cents, { locale, currency });
  const date = (value: string) => formatDateOnly(value, locale);

  return (
    <div>
      <PrintToolbar
        backHref={`/invoices/${invoice.id}`}
        backLabel={t('backToInvoice')}
        pdfHref={`/api/documents/invoices/${invoice.id}`}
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
              {t('invoiceTitle')}
            </p>
            <p className="text-sm font-semibold">{invoice.number}</p>
            <p className="text-xs text-slate-600">
              {t('statusLabel')}: {tb(`invoiceStatus.${invoice.status}`)}
            </p>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 py-5 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('billedTo')}
            </p>
            <p className="text-base font-semibold break-words">{invoice.member.fullName}</p>
            {invoice.member.documentNumber ? (
              <p className="text-xs text-slate-600">
                {t('documentLabel')}: {invoice.member.documentNumber}
              </p>
            ) : null}
            {invoice.member.email ? (
              <p className="text-xs break-all text-slate-600">{invoice.member.email}</p>
            ) : null}
          </div>
          <dl className="space-y-1 text-sm sm:text-right">
            <div className="flex justify-between gap-4 sm:justify-end">
              <dt className="text-slate-600">{t('issueDate')}:</dt>
              <dd className="font-medium">{date(invoice.issueDate)}</dd>
            </div>
            <div className="flex justify-between gap-4 sm:justify-end">
              <dt className="text-slate-600">{t('dueDate')}:</dt>
              <dd className="font-medium">{date(invoice.dueDate)}</dd>
            </div>
            <div className="flex justify-between gap-4 sm:justify-end">
              <dt className="text-slate-600">{t('currency')}:</dt>
              <dd className="font-medium">{invoice.currency}</dd>
            </div>
          </dl>
        </section>

        <section>
          <div className="hidden grid-cols-[minmax(0,1fr)_3rem_7rem_6rem_7rem] gap-2 border-b border-slate-200 pb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:grid">
            <span>{t('description')}</span>
            <span className="text-right">{t('quantity')}</span>
            <span className="text-right">{t('unitValue')}</span>
            <span className="text-right">{t('discount')}</span>
            <span className="text-right">{t('total')}</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {invoice.lines.map((line) => (
              <li
                key={line.id}
                className="grid grid-cols-1 gap-1 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_3rem_7rem_6rem_7rem] sm:gap-2"
              >
                <span className="font-medium break-words sm:font-normal">{line.description}</span>
                <span className="text-xs text-slate-600 sm:text-right sm:text-sm">
                  <span className="sm:hidden">{t('quantity')}: </span>
                  {line.quantity}
                </span>
                <span className="text-xs text-slate-600 tabular-nums sm:text-right sm:text-sm">
                  {money(line.unitAmountCents)}
                </span>
                <span className="text-xs text-slate-600 tabular-nums sm:text-right sm:text-sm">
                  {line.discountCents > 0 ? `- ${money(line.discountCents)}` : '—'}
                </span>
                <span className="font-semibold tabular-nums sm:text-right">
                  {money(line.lineTotalCents)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-5 flex justify-end border-t border-slate-200 pt-4">
          <dl className="w-full max-w-xs space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-600">{t('subtotal')}</dt>
              <dd className="tabular-nums">{money(invoice.subtotalCents)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-600">{t('discount')}</dt>
              <dd className="tabular-nums">- {money(invoice.discountCents)}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-slate-200 pt-1.5 text-base font-bold">
              <dt>{t('total')}</dt>
              <dd className="tabular-nums">{money(invoice.totalCents)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-600">{t('paid')}</dt>
              <dd className="tabular-nums">{money(invoice.amountPaidCents)}</dd>
            </div>
            <div className="flex justify-between gap-4 rounded bg-slate-50 px-2 py-1.5 font-semibold">
              <dt>{t('balanceDue')}</dt>
              <dd className="tabular-nums">{money(invoice.balanceCents)}</dd>
            </div>
          </dl>
        </section>

        {invoice.payments.length > 0 ? (
          <section className="mt-6 border-t border-slate-200 pt-4">
            <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {t('payments')}
            </h2>
            <ul className="space-y-1.5 text-sm">
              {invoice.payments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="text-xs break-words text-slate-700 sm:text-sm">
                    {formatDateTimeInTimeZone(
                      payment.paidAt ?? payment.createdAt,
                      ctx.settings.timezone,
                      locale,
                    )}{' '}
                    · {tb(`paymentMethod.${payment.method}`)} ·{' '}
                    {payment.receiptNumber ?? t('pendingReceipt')} ·{' '}
                    {tb(`paymentStatus.${payment.status}`)}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {money(
                      payment.allocatedCents > 0 ? payment.allocatedCents : payment.amountCents,
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {invoice.status === 'void' ? (
          <p className="mt-5 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            {t('voidNotice')}
            {invoice.voidReason ? ` (${invoice.voidReason})` : ''}
          </p>
        ) : null}

        <footer className="mt-6 border-t border-slate-200 pt-4 text-[11px] text-slate-500">
          <p>
            {t('generatedNote', {
              date: formatDateTimeInTimeZone(new Date(), ctx.settings.timezone, locale),
            })}
          </p>
          <p className="mt-1 print:hidden">{t('printHint')}</p>
        </footer>
      </article>
    </div>
  );
}
