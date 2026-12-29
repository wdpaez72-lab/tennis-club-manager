'use server';

import { revalidatePath } from 'next/cache';
import { ZodError } from 'zod';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { zodFieldErrors } from '@/lib/zod-errors';
import { requireOrgContext } from '@/modules/organizations/context';
import { assignUserRole, removeUserRole } from './service';

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function actionError(error: unknown, fallback: string): FormActionState {
  if (error instanceof ZodError) {
    return {
      status: 'error',
      message: error.issues[0]?.message ?? 'Revisa los campos marcados.',
      fieldErrors: zodFieldErrors(error),
    };
  }
  if (isAppError(error)) {
    return { status: 'error', message: error.message, code: error.code };
  }
  console.error('[users] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

/** Assign an organization role to a club user (requires `roles:assign`). */
export async function assignRoleAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const result = await assignUserRole(ctx, {
      userId: formText(formData, 'userId'),
      roleKey: formText(formData, 'roleKey'),
    });
    revalidatePath('/staff');
    return {
      status: 'success',
      message: result.assigned ? 'Rol asignado correctamente.' : 'El usuario ya tenía ese rol.',
    };
  } catch (error) {
    return actionError(error, 'No se pudo asignar el rol. Inténtalo de nuevo.');
  }
}

/** Remove an organization role, protecting the last administrator. */
export async function removeRoleAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    await removeUserRole(ctx, {
      userId: formText(formData, 'userId'),
      roleKey: formText(formData, 'roleKey'),
    });
    revalidatePath('/staff');
    return { status: 'success', message: 'Rol retirado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo retirar el rol. Inténtalo de nuevo.');
  }
}
