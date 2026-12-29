'use server';

import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { ZodError } from 'zod';
import { redirect } from '@/i18n/navigation';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { parseMajorAmountToMinor } from '@/lib/money';
import { zodFieldErrors } from '@/lib/zod-errors';
import { requireOrgContext } from '@/modules/organizations/context';
import { cancelCharge, createCharge } from './charges';
import { createInvoice, issueInvoice, voidInvoice } from './invoices';
import { confirmPayment, recordPayment, voidPayment } from './payments';
import { runBilling, syncSubscriptionStatuses } from './billing';
import { resolveWompiMismatch, retryWompiTransaction, startCheckout } from './wompi';
import { createChargeSchema, createInvoiceSchema, voidPaymentSchema } from './validation';

function detailsToFieldErrors(details: unknown): Record<string, string> | undefined {
  if (!Array.isArray(details)) return undefined;
  const errors: Record<string, string> = {};
  for (const item of details) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { path?: unknown }).path === 'string' &&
      typeof (item as { message?: unknown }).message === 'string'
    ) {
      const path = (item as { path: string }).path;
      if (path && !errors[path]) errors[path] = (item as { message: string }).message;
    }
  }
  return Object.keys(errors).length > 0 ? errors : undefined;
}

function actionError(error: unknown, fallback: string): FormActionState {
  if (error instanceof ZodError) {
    return {
      status: 'error',
      message: 'Revisa los campos marcados.',
      fieldErrors: zodFieldErrors(error),
    };
  }
  if (isAppError(error)) {
    return {
      status: 'error',
      message: error.message,
      code: error.code,
      fieldErrors: detailsToFieldErrors(error.details),
    };
  }
  console.error('[finance] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function optionalText(formData: FormData, key: string): string | null {
  const value = text(formData, key).trim();
  return value === '' ? null : value;
}

function checkbox(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === 'on' || value === 'true' || value === '1';
}

function amountField(formData: FormData, key: string, currency: string): number | null {
  const raw = text(formData, key).trim();
  if (raw === '') return null;
  return parseMajorAmountToMinor(raw, currency);
}

function revalidateFinancePaths(memberId?: string | null): void {
  revalidatePath('/invoices');
  revalidatePath('/payments');
  revalidatePath('/billing');
  revalidatePath('/payments/wompi');
  revalidatePath('/profile');
  revalidatePath('/dashboard');
  revalidatePath('/plans');
  revalidatePath('/discounts');
  if (memberId) {
    revalidatePath(`/members/${memberId}`);
    revalidatePath('/members');
  }
}

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

export async function createChargeAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const memberId = text(formData, 'memberId');
    const amount = amountField(formData, 'amount', ctx.settings.currency);
    const discountRaw = text(formData, 'discount').trim();
    const discount =
      discountRaw === '' ? 0 : amountField(formData, 'discount', ctx.settings.currency);
    const parsed = createChargeSchema.safeParse({
      memberId,
      type: text(formData, 'type') || 'one_off',
      description: text(formData, 'description'),
      amountCents: amount ?? Number.NaN,
      discountCents: discount ?? Number.NaN,
      dueDate: text(formData, 'dueDate'),
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await createCharge(ctx, parsed.data);
    revalidateFinancePaths(memberId);
    return { status: 'success', message: 'Cargo creado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo crear el cargo. Inténtalo de nuevo.');
  }
}

export async function cancelChargeAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const chargeId = text(formData, 'chargeId');
  const memberId = text(formData, 'memberId');
  await cancelCharge(ctx, chargeId);
  revalidateFinancePaths(memberId);
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export async function createInvoiceAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let invoiceId: string;
  try {
    const ctx = await requireOrgContext();
    const memberId = text(formData, 'memberId');
    const chargeIds = formData
      .getAll('chargeIds')
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '');
    const parsed = createInvoiceSchema.safeParse({
      memberId,
      chargeIds: chargeIds.length > 0 ? chargeIds : undefined,
      issueDate: optionalText(formData, 'issueDate') ?? undefined,
      dueDate: optionalText(formData, 'dueDate') ?? undefined,
      asDraft: checkbox(formData, 'asDraft'),
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const invoice = await createInvoice(ctx, parsed.data);
    invoiceId = invoice.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear la factura. Inténtalo de nuevo.');
  }
  revalidateFinancePaths(text(formData, 'memberId'));
  const locale = await getLocale();
  redirect({ href: `/invoices/${invoiceId}`, locale });
  return { status: 'success', message: 'Factura creada correctamente.' };
}

/** One-click "bill open charges" from the member billing tab. */
export async function billOpenChargesAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let invoiceId: string;
  const memberId = text(formData, 'memberId');
  try {
    const ctx = await requireOrgContext();
    const invoice = await createInvoice(ctx, { memberId });
    invoiceId = invoice.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear la factura. Inténtalo de nuevo.');
  }
  revalidateFinancePaths(memberId);
  const locale = await getLocale();
  redirect({ href: `/invoices/${invoiceId}?print=1`, locale });
  return { status: 'success', message: 'Factura creada correctamente.' };
}

export async function issueInvoiceAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const invoiceId = text(formData, 'invoiceId');
  await issueInvoice(ctx, invoiceId);
  revalidateFinancePaths(null);
  revalidatePath(`/invoices/${invoiceId}`);
}

export async function voidInvoiceAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const invoiceId = text(formData, 'invoiceId');
    const reason = text(formData, 'reason');
    if (reason.trim().length < 2) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: { reason: 'Ingresa la razón de la anulación.' },
      };
    }
    await voidInvoice(ctx, invoiceId, { reason });
    revalidateFinancePaths(null);
    revalidatePath(`/invoices/${invoiceId}`);
    return { status: 'success', message: 'Factura anulada correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo anular la factura. Inténtalo de nuevo.');
  }
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export async function recordPaymentAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const invoiceId = optionalText(formData, 'invoiceId');
    const memberId = optionalText(formData, 'memberId');
    const amount = amountField(formData, 'amount', ctx.settings.currency);
    const payment = await recordPayment(ctx, {
      invoiceId: invoiceId ?? undefined,
      memberId: memberId ?? undefined,
      amountCents: amount ?? Number.NaN,
      method: (text(formData, 'method') || 'cash') as 'cash' | 'bank_transfer',
      reference: optionalText(formData, 'reference'),
      notes: optionalText(formData, 'notes'),
    });
    revalidateFinancePaths(payment.payment.memberId);
    revalidatePath(`/invoices/${payment.payment.invoiceId ?? ''}`);
    const message =
      payment.payment.status === 'confirmed'
        ? `Pago registrado correctamente. Recibo ${payment.payment.receiptNumber}.`
        : 'Transferencia registrada. Queda pendiente de confirmación por finanzas.';
    return { status: 'success', message };
  } catch (error) {
    return actionError(error, 'No se pudo registrar el pago. Inténtalo de nuevo.');
  }
}

export async function confirmPaymentAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const paymentId = text(formData, 'paymentId');
  const payment = await confirmPayment(ctx, paymentId);
  revalidateFinancePaths(payment.payment.memberId);
  if (payment.payment.invoiceId) revalidatePath(`/invoices/${payment.payment.invoiceId}`);
}

export async function voidPaymentAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const paymentId = text(formData, 'paymentId');
    const raw = {
      reason: optionalText(formData, 'reason'),
    };
    const parsed = voidPaymentSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const payment = await voidPayment(ctx, paymentId, parsed.data);
    revalidateFinancePaths(payment.payment.memberId);
    if (payment.payment.invoiceId) revalidatePath(`/invoices/${payment.payment.invoiceId}`);
    return { status: 'success', message: 'Pago anulado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo anular el pago. Inténtalo de nuevo.');
  }
}

// ---------------------------------------------------------------------------
// Online payments (Wompi)
// ---------------------------------------------------------------------------

/** Create the hosted checkout session for an invoice and return its URL. */
export async function startOnlinePaymentAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const invoiceId = text(formData, 'invoiceId');
    if (!invoiceId) return { status: 'error', message: 'No se encontró la factura solicitada.' };
    const { checkoutUrl } = await startCheckout(ctx, invoiceId);
    return {
      status: 'success',
      message: 'Redirigiendo a la pasarela de pago…',
      redirectUrl: checkoutUrl,
    };
  } catch (error) {
    return actionError(error, 'No se pudo iniciar el pago en línea. Inténtalo de nuevo.');
  }
}

export async function retryWompiTransactionAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const transactionId = text(formData, 'transactionId');
    await retryWompiTransaction(ctx, transactionId);
    revalidateFinancePaths(null);
    return { status: 'success', message: 'Reconciliación ejecutada correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo conciliar la transacción.');
  }
}

export async function resolveWompiMismatchAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const transactionId = text(formData, 'transactionId');
    const resolved = await resolveWompiMismatch(ctx, transactionId);
    revalidateFinancePaths(null);
    return {
      status: 'success',
      message: `Pago aplicado correctamente. Recibo ${resolved.receiptNumber}.`,
    };
  } catch (error) {
    return actionError(error, 'No se pudo aplicar el pago pendiente de revisión.');
  }
}

// ---------------------------------------------------------------------------
// Billing run & subscription statuses
// ---------------------------------------------------------------------------

export async function runBillingAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const asOfDate = optionalText(formData, 'asOfDate') ?? undefined;
    const run = await runBilling(ctx, { asOfDate });
    revalidateFinancePaths(null);
    if (run.status === 'failed') {
      return {
        status: 'error',
        message: run.errorMessage ?? 'No se pudo completar la cobranza.',
      };
    }
    return {
      status: 'success',
      message: `Cobranza ejecutada: ${run.invoicesCreatedCount} factura(s) generada(s).`,
    };
  } catch (error) {
    return actionError(error, 'No se pudo ejecutar la cobranza. Inténtalo de nuevo.');
  }
}

export async function syncSubscriptionStatusesAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const asOfDate = optionalText(formData, 'asOfDate') ?? undefined;
    const result = await syncSubscriptionStatuses(ctx, { asOfDate });
    revalidateFinancePaths(null);
    return {
      status: 'success',
      message: `Estados actualizados: ${result.changed} cambio(s).`,
    };
  } catch (error) {
    return actionError(error, 'No se pudieron actualizar los estados.');
  }
}
