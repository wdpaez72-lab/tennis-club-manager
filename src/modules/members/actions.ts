'use server';

import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { ZodError } from 'zod';
import { redirect } from '@/i18n/navigation';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { firstZodMessage, zodFieldErrors } from '@/lib/zod-errors';
import { requireOrgContext } from '@/modules/organizations/context';
import { archiveMember, createMember, linkGuardian, unlinkGuardian, updateMember } from './service';
import { createMemberSchema, linkGuardianSchema, updateMemberSchema } from './validation';

/** Inputs rendered by the member form (absent fields are ignored on update). */
const MEMBER_FORM_FIELDS = [
  'firstName',
  'lastName',
  'birthDate',
  'documentType',
  'documentNumber',
  'email',
  'phone',
  'address',
  'emergencyContactName',
  'emergencyContactPhone',
  'medicalNotes',
  'notes',
  'status',
  'joinedAt',
] as const;

function readMemberForm(formData: FormData): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const field of MEMBER_FORM_FIELDS) {
    const value = formData.get(field);
    if (typeof value === 'string') raw[field] = value;
  }
  return raw;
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
    return { status: 'error', message: error.message, code: error.code };
  }
  console.error('[members] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

/** Create a member profile and open its detail page. */
export async function createMemberAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let createdId: string;
  try {
    const ctx = await requireOrgContext();
    const parsed = createMemberSchema.safeParse(readMemberForm(formData));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const member = await createMember(ctx, parsed.data);
    createdId = member.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear el miembro. Inténtalo de nuevo.');
  }

  revalidatePath('/members');
  const locale = await getLocale();
  redirect({ href: `/members/${createdId}`, locale });
  return { status: 'success', message: 'Miembro creado correctamente.' };
}

/** Update an existing member profile from the edit form. */
export async function updateMemberAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const memberId = formData.get('memberId');
    if (typeof memberId !== 'string' || memberId.trim() === '') {
      return { status: 'error', message: 'No se encontró el miembro solicitado.' };
    }
    const parsed = updateMemberSchema.safeParse(readMemberForm(formData));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const member = await updateMember(ctx, memberId, parsed.data);
    revalidatePath('/members');
    revalidatePath(`/members/${member.id}`);
    revalidatePath('/profile');
    return { status: 'success', message: 'Cambios guardados correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar el miembro. Inténtalo de nuevo.');
  }
}

/** Archive (inactive) or reactivate (active) a member from the detail page. */
export async function setMemberStatusAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const memberId =
    typeof formData.get('memberId') === 'string' ? String(formData.get('memberId')) : '';
  const nextStatus = formData.get('status') === 'active' ? 'active' : 'inactive';
  if (nextStatus === 'inactive') {
    await archiveMember(ctx, memberId);
  } else {
    await updateMember(ctx, memberId, { status: 'active' });
  }
  revalidatePath('/members');
  revalidatePath(`/members/${memberId}`);
  revalidatePath('/profile');
}

/** Link an existing adult club member account as guardian of a junior. */
export async function linkGuardianAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const memberId =
      typeof formData.get('memberId') === 'string' ? String(formData.get('memberId')) : '';
    const parsed = linkGuardianSchema.safeParse({
      guardianUserId: formData.get('guardianUserId') ?? '',
      guardianEmail: null,
      relationship: formData.get('relationship') ?? '',
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: firstZodMessage(parsed.error),
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await linkGuardian(ctx, memberId, parsed.data);
    revalidatePath(`/members/${memberId}`);
    revalidatePath('/profile');
    return { status: 'success', message: 'Acudiente vinculado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo vincular al acudiente. Inténtalo de nuevo.');
  }
}

/** Remove a guardian link (or a pending guardian slot) from a junior. */
export async function unlinkGuardianAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const memberId =
    typeof formData.get('memberId') === 'string' ? String(formData.get('memberId')) : '';
  const guardianId =
    typeof formData.get('guardianId') === 'string' ? String(formData.get('guardianId')) : '';
  await unlinkGuardian(ctx, memberId, guardianId);
  revalidatePath(`/members/${memberId}`);
  revalidatePath('/profile');
}
