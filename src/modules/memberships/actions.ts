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
import {
  attachDiscount,
  createSubscription,
  removeDiscount,
  updateSubscription,
} from './subscriptions';
import { createDiscount, setDiscountActive, updateDiscount } from './discounts';
import { createPlan, setPlanActive, updatePlan } from './plans';
import {
  createDiscountSchema,
  createPlanSchema,
  createSubscriptionSchema,
  updateDiscountSchema,
  updatePlanSchema,
  updateSubscriptionSchema,
} from './validation';

function actionError(error: unknown, fallback: string): FormActionState {
  if (error instanceof ZodError) {
    return {
      status: 'error',
      message: 'Revisa los campos marcados.',
      fieldErrors: zodFieldErrors(error),
    };
  }
  if (isAppError(error)) {
    return { status: 'error', message: error.message, code: error.code };
  }
  console.error('[memberships] Unexpected action error', error);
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

/** Major-unit COP amount from a form field; returns `NaN` marker handled by schema error. */
function amountField(formData: FormData, key: string, currency: string): number | null {
  const raw = text(formData, key).trim();
  if (raw === '') return null;
  const parsed = parseMajorAmountToMinor(raw, currency);
  return parsed;
}

function revalidateBillingPaths(memberId?: string): void {
  revalidatePath('/plans');
  revalidatePath('/discounts');
  revalidatePath('/invoices');
  revalidatePath('/payments');
  revalidatePath('/billing');
  revalidatePath('/dashboard');
  revalidatePath('/profile');
  if (memberId) revalidatePath(`/members/${memberId}`);
}

// ---------------------------------------------------------------------------
// Membership plans
// ---------------------------------------------------------------------------

function readPlanForm(formData: FormData, currency: string) {
  const price = amountField(formData, 'price', currency);
  const joiningFeeRaw = text(formData, 'joiningFee').trim();
  const joiningFee = joiningFeeRaw === '' ? 0 : amountField(formData, 'joiningFee', currency);
  return {
    name: text(formData, 'name'),
    description: optionalText(formData, 'description'),
    priceCents: price ?? Number.NaN,
    billingPeriod: text(formData, 'billingPeriod') || 'monthly',
    joiningFeeCents: joiningFee ?? Number.NaN,
    gracePeriodDays: text(formData, 'gracePeriodDays').trim() || null,
    active: checkbox(formData, 'active'),
  };
}

export async function createPlanAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let createdId: string;
  try {
    const ctx = await requireOrgContext();
    const parsed = createPlanSchema.safeParse(readPlanForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const plan = await createPlan(ctx, parsed.data);
    createdId = plan.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear el plan. Inténtalo de nuevo.');
  }
  revalidateBillingPaths();
  const locale = await getLocale();
  redirect({ href: `/plans/${createdId}`, locale });
  return { status: 'success', message: 'Plan creado correctamente.' };
}

export async function updatePlanAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const planId = text(formData, 'planId');
    if (planId.trim() === '') {
      return { status: 'error', message: 'No se encontró el plan solicitado.' };
    }
    const parsed = updatePlanSchema.safeParse(readPlanForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await updatePlan(ctx, planId, parsed.data);
    revalidateBillingPaths();
    return { status: 'success', message: 'Plan guardado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar el plan. Inténtalo de nuevo.');
  }
}

export async function setPlanActiveAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const planId = text(formData, 'planId');
  const active = text(formData, 'active') === 'true';
  await setPlanActive(ctx, planId, active);
  revalidateBillingPaths();
}

// ---------------------------------------------------------------------------
// Discounts
// ---------------------------------------------------------------------------

/** Percentage form field is entered in percent (e.g. 50 or 12.5) and stored as basis points. */
function readDiscountForm(formData: FormData, currency: string) {
  const type = text(formData, 'type') || 'percentage';
  const rawValue = text(formData, 'value').trim().replace(',', '.');
  let value: number;
  if (type === 'percentage') {
    const percent = Number(rawValue);
    value = Number.isFinite(percent) ? Math.round(percent * 100) : Number.NaN;
  } else {
    const parsed = amountField(formData, 'value', currency);
    value = parsed ?? Number.NaN;
  }
  return {
    name: text(formData, 'name'),
    reason: text(formData, 'reason'),
    type,
    value,
    scope: text(formData, 'scope') || 'membership_plan',
    planId: optionalText(formData, 'planId'),
    category: text(formData, 'category') || 'other',
    active: checkbox(formData, 'active'),
  };
}

export async function createDiscountAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let createdId: string;
  try {
    const ctx = await requireOrgContext();
    const parsed = createDiscountSchema.safeParse(
      readDiscountForm(formData, ctx.settings.currency),
    );
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const discount = await createDiscount(ctx, parsed.data);
    createdId = discount.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear el descuento. Inténtalo de nuevo.');
  }
  revalidateBillingPaths();
  const locale = await getLocale();
  redirect({ href: `/discounts/${createdId}`, locale });
  return { status: 'success', message: 'Descuento creado correctamente.' };
}

export async function updateDiscountAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const discountId = text(formData, 'discountId');
    if (discountId.trim() === '') {
      return { status: 'error', message: 'No se encontró el descuento solicitado.' };
    }
    const parsed = updateDiscountSchema.safeParse(
      readDiscountForm(formData, ctx.settings.currency),
    );
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await updateDiscount(ctx, discountId, parsed.data);
    revalidateBillingPaths();
    return { status: 'success', message: 'Descuento guardado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar el descuento. Inténtalo de nuevo.');
  }
}

export async function setDiscountActiveAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const discountId = text(formData, 'discountId');
  const active = text(formData, 'active') === 'true';
  await setDiscountActive(ctx, discountId, active);
  revalidateBillingPaths();
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

export async function createSubscriptionAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let memberId: string;
  try {
    const ctx = await requireOrgContext();
    memberId = text(formData, 'memberId');
    const parsed = createSubscriptionSchema.safeParse({
      memberId,
      planId: text(formData, 'planId'),
      startDate: text(formData, 'startDate'),
      endDate: optionalText(formData, 'endDate'),
      billingDay: text(formData, 'billingDay').trim() || undefined,
      nextInvoiceDate: text(formData, 'nextInvoiceDate').trim() || undefined,
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await createSubscription(ctx, parsed.data);
  } catch (error) {
    return actionError(error, 'No se pudo asignar la membresía. Inténtalo de nuevo.');
  }
  revalidateBillingPaths(memberId);
  const locale = await getLocale();
  redirect({ href: `/members/${memberId}?tab=billing`, locale });
  return { status: 'success', message: 'Membresía asignada correctamente.' };
}

export async function updateSubscriptionAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const subscriptionId = text(formData, 'subscriptionId');
    const memberId = text(formData, 'memberId');
    if (subscriptionId.trim() === '') {
      return { status: 'error', message: 'No se encontró la suscripción solicitada.' };
    }
    const parsed = updateSubscriptionSchema.safeParse({
      planId: text(formData, 'planId') || undefined,
      startDate: text(formData, 'startDate') || undefined,
      endDate: optionalText(formData, 'endDate'),
      billingDay: text(formData, 'billingDay').trim() || undefined,
      status: text(formData, 'status') || undefined,
      nextInvoiceDate: text(formData, 'nextInvoiceDate') || undefined,
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await updateSubscription(ctx, subscriptionId, parsed.data);
    revalidateBillingPaths(memberId);
    return { status: 'success', message: 'Membresía actualizada correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar la membresía. Inténtalo de nuevo.');
  }
}

export async function attachDiscountAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const subscriptionId = text(formData, 'subscriptionId');
    const discountId = text(formData, 'discountId');
    if (discountId.trim() === '') {
      return {
        status: 'error',
        message: 'Selecciona un descuento.',
        fieldErrors: { discountId: 'Selecciona un descuento.' },
      };
    }
    await attachDiscount(ctx, subscriptionId, { discountId });
    revalidateBillingPaths(text(formData, 'memberId'));
    return { status: 'success', message: 'Descuento aplicado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo aplicar el descuento.');
  }
}

export async function removeDiscountAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const subscriptionId = text(formData, 'subscriptionId');
  const discountId = text(formData, 'discountId');
  await removeDiscount(ctx, subscriptionId, discountId);
  revalidateBillingPaths(text(formData, 'memberId'));
}
