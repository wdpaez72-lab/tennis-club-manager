'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { ZodError } from 'zod';
import { redirect } from '@/i18n/navigation';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { zodFieldErrors } from '@/lib/zod-errors';
import { getAuth } from '@/modules/auth/auth';
import { requireOrgContext } from '@/modules/organizations/context';
import {
  acceptInvitation,
  createGuardianInvitation,
  createMemberInvitation,
  createStaffInvitation,
  resendInvitation,
  revokeInvitation,
} from './service';
import { acceptInvitationSchema } from './validation';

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
  console.error('[invitations] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

function revalidateInvitationViews(memberId?: string | null): void {
  revalidatePath('/invitations');
  revalidatePath('/staff');
  if (memberId) revalidatePath(`/members/${memberId}`);
}

/** Invite an adult member (without an account) to set their password. */
export async function createMemberInviteAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const memberId = formText(formData, 'memberId');
    const email = formText(formData, 'email').trim();
    const created = await createMemberInvitation(ctx, {
      memberId,
      email: email === '' ? null : email,
    });
    revalidateInvitationViews(memberId);
    return {
      status: 'success',
      message: 'Invitación creada. Comparte el enlace con la persona invitada.',
      inviteUrl: created.inviteUrl,
    };
  } catch (error) {
    return actionError(error, 'No se pudo crear la invitación. Inténtalo de nuevo.');
  }
}

/** Invite a guardian by email for a junior member (creates a pending guardian link). */
export async function createGuardianInviteAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const memberId = formText(formData, 'memberId');
    const created = await createGuardianInvitation(ctx, {
      memberId,
      email: formText(formData, 'email'),
      relationship: formText(formData, 'relationship'),
    });
    revalidateInvitationViews(memberId);
    return {
      status: 'success',
      message: 'Invitación creada. Comparte el enlace con el acudiente.',
      inviteUrl: created.inviteUrl,
    };
  } catch (error) {
    return actionError(error, 'No se pudo crear la invitación. Inténtalo de nuevo.');
  }
}

/** Invite a staff member with an intended role. */
export async function createStaffInviteAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const created = await createStaffInvitation(ctx, {
      email: formText(formData, 'email'),
      roleKey: formText(formData, 'roleKey') as Parameters<
        typeof createStaffInvitation
      >[1]['roleKey'],
    });
    revalidateInvitationViews();
    return {
      status: 'success',
      message: 'Invitación creada. Comparte el enlace con la persona invitada.',
      inviteUrl: created.inviteUrl,
    };
  } catch (error) {
    return actionError(error, 'No se pudo crear la invitación. Inténtalo de nuevo.');
  }
}

/** Reissue the link of a pending (or expired) invitation. The previous link stops working. */
export async function resendInvitationAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const created = await resendInvitation(ctx, formText(formData, 'invitationId'));
    revalidateInvitationViews(created.invitation.memberId);
    return {
      status: 'success',
      message: 'Invitación reenviada con un enlace nuevo. El enlace anterior ya no funciona.',
      inviteUrl: created.inviteUrl,
    };
  } catch (error) {
    return actionError(error, 'No se pudo reenviar la invitación. Inténtalo de nuevo.');
  }
}

/** Revoke a pending invitation. */
export async function revokeInvitationAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const invitation = await revokeInvitation(ctx, formText(formData, 'invitationId'));
    revalidateInvitationViews(invitation.memberId);
    return { status: 'success', message: 'Invitación revocada.' };
  } catch (error) {
    return actionError(error, 'No se pudo revocar la invitación. Inténtalo de nuevo.');
  }
}

/**
 * Public invitation acceptance used by `/invite/[token]`: creates the account
 * with the chosen password, links the member profile / guardian / staff role
 * and starts a session so the new user lands in their portal.
 */
export async function acceptInvitationAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const token = formText(formData, 'token');
  const rawName = formText(formData, 'name');
  const password = formText(formData, 'password');
  const confirmPassword = formText(formData, 'confirmPassword');

  const parsed = acceptInvitationSchema.safeParse({ name: rawName, password });
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) {
    Object.assign(fieldErrors, zodFieldErrors(parsed.error));
  }
  if (confirmPassword !== password) {
    fieldErrors.confirmPassword = 'Las contraseñas no coinciden.';
  }
  if (!parsed.success || Object.keys(fieldErrors).length > 0) {
    return { status: 'error', message: 'Revisa los campos marcados.', fieldErrors };
  }

  let result: Awaited<ReturnType<typeof acceptInvitation>>;
  try {
    result = await acceptInvitation(token, parsed.data);
  } catch (error) {
    return actionError(error, 'No se pudo aceptar la invitación. Inténtalo de nuevo.');
  }

  let signedIn = false;
  try {
    await getAuth().api.signInEmail({
      body: { email: result.email, password: parsed.data.password },
      headers: await headers(),
    });
    signedIn = true;
  } catch (error) {
    console.error('[invitations] Account created but automatic sign-in failed', error);
  }

  const locale = await getLocale();
  redirect({ href: signedIn ? '/dashboard' : '/login', locale });
  return {
    status: 'error',
    message:
      'Tu cuenta se creó, pero no se pudo iniciar sesión automáticamente. Inicia sesión con tu correo y contraseña.',
  };
}
