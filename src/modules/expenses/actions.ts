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
import { deleteAttachment, uploadAttachment, type Attachment } from '@/modules/storage/attachments';
import { createExpense, deleteExpense, getExpense, updateExpense } from './service';
import { createExpenseSchema, updateExpenseSchema } from './validation';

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
  console.error('[expenses] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function checkbox(formData: FormData, key: string): boolean {
  return text(formData, key) === 'on';
}

function revalidateExpenses(): void {
  revalidatePath('/expenses');
  revalidatePath('/reports');
  revalidatePath('/dashboard');
}

async function uploadReceiptFromForm(
  ctx: Awaited<ReturnType<typeof requireOrgContext>>,
  formData: FormData,
): Promise<Attachment | null> {
  const file = formData.get('receipt');
  if (!file || typeof file === 'string') return null;
  const candidate = file as File;
  if (!candidate.name || candidate.size === 0) return null;
  const buffer = new Uint8Array(await candidate.arrayBuffer());
  return uploadAttachment(ctx, {
    fileName: candidate.name,
    contentType: candidate.type || 'application/octet-stream',
    data: buffer,
  });
}

function readExpenseForm(formData: FormData, currency: string) {
  const amountRaw = text(formData, 'amount').trim();
  const amountCents =
    amountRaw === '' ? Number.NaN : (parseMajorAmountToMinor(amountRaw, currency) ?? Number.NaN);
  return {
    category: text(formData, 'category') || 'other',
    vendor: text(formData, 'vendor'),
    description: text(formData, 'description'),
    amountCents,
    expenseDate: text(formData, 'expenseDate'),
    paymentMethod: text(formData, 'paymentMethod') || 'cash',
    reference: text(formData, 'reference').trim() || null,
    notes: text(formData, 'notes').trim() || null,
  };
}

export async function createExpenseAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let uploaded: Attachment | null = null;
  try {
    const ctx = await requireOrgContext();
    const parsed = createExpenseSchema.safeParse(readExpenseForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    uploaded = await uploadReceiptFromForm(ctx, formData);
    await createExpense(ctx, { ...parsed.data, attachmentId: uploaded?.id ?? null });
  } catch (error) {
    if (uploaded) {
      try {
        const ctx = await requireOrgContext();
        await deleteAttachment(
          { organizationId: ctx.organizationId, user: { id: ctx.user.id } },
          uploaded.id,
        );
      } catch (cleanupError) {
        console.error('[expenses] No se pudo limpiar el comprobante subido', cleanupError);
      }
    }
    return actionError(error, 'No se pudo registrar el gasto. Inténtalo de nuevo.');
  }
  revalidateExpenses();
  const locale = await getLocale();
  redirect({ href: '/expenses', locale });
  return { status: 'success', message: 'Gasto registrado correctamente.' };
}

export async function updateExpenseAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let uploaded: Attachment | null = null;
  let previousAttachmentId: string | null = null;
  let nextAttachmentId: string | null | undefined;
  try {
    const ctx = await requireOrgContext();
    const expenseId = text(formData, 'expenseId');
    if (!expenseId) return { status: 'error', message: 'No se encontró el gasto solicitado.' };
    const parsed = updateExpenseSchema.safeParse(readExpenseForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const existing = await getExpense(ctx, expenseId);
    previousAttachmentId = existing.attachmentId;
    uploaded = await uploadReceiptFromForm(ctx, formData);
    if (uploaded) nextAttachmentId = uploaded.id;
    else if (checkbox(formData, 'removeReceipt')) nextAttachmentId = null;
    else nextAttachmentId = undefined;
    await updateExpense(ctx, expenseId, {
      ...parsed.data,
      ...(nextAttachmentId !== undefined ? { attachmentId: nextAttachmentId } : {}),
    });
    if (
      previousAttachmentId &&
      nextAttachmentId !== undefined &&
      previousAttachmentId !== nextAttachmentId
    ) {
      try {
        await deleteAttachment(
          { organizationId: ctx.organizationId, user: { id: ctx.user.id } },
          previousAttachmentId,
        );
      } catch (cleanupError) {
        console.error('[expenses] No se pudo eliminar el comprobante anterior', cleanupError);
      }
    }
  } catch (error) {
    if (uploaded) {
      try {
        const ctx = await requireOrgContext();
        await deleteAttachment(
          { organizationId: ctx.organizationId, user: { id: ctx.user.id } },
          uploaded.id,
        );
      } catch (cleanupError) {
        console.error('[expenses] No se pudo limpiar el comprobante subido', cleanupError);
      }
    }
    return actionError(error, 'No se pudo actualizar el gasto. Inténtalo de nuevo.');
  }
  revalidateExpenses();
  return { status: 'success', message: 'Gasto guardado correctamente.' };
}

export async function deleteExpenseAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  await deleteExpense(ctx, text(formData, 'expenseId'));
  revalidateExpenses();
  const locale = await getLocale();
  redirect({ href: '/expenses', locale });
}
