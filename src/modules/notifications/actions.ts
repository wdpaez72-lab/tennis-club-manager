'use server';

import { revalidatePath } from 'next/cache';
import { ZodError } from 'zod';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { zodFieldErrors } from '@/lib/zod-errors';
import { requireOrgContext } from '@/modules/organizations/context';
import { createAnnouncement, previewAnnouncementAudience, sendAnnouncement } from './announcements';
import {
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreferences,
} from './service';
import {
  announcementAudienceSchema,
  createAnnouncementSchema,
  type AnnouncementAudienceInput,
} from './validation';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from './types';
import { isPreferenceEditable } from './preferences';

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function texts(formData: FormData, key: string): string[] {
  return formData
    .getAll(key)
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    .map((value) => value.trim());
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
  console.error('[notifications] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

function revalidateInbox(): void {
  revalidatePath('/notifications');
  revalidatePath('/notifications/preferences');
  revalidatePath('/dashboard');
  // The bell + unread badge live in the shared app shell layout.
  revalidatePath('/', 'layout');
}

/** Mark one of the caller's notifications as read (inbox row button). */
export async function markNotificationReadAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const id = text(formData, 'notificationId');
  if (id) await markNotificationRead(ctx, id);
  revalidateInbox();
}

/** Mark every unread notification of the caller as read. */
export async function markAllNotificationsReadAction(): Promise<void> {
  const ctx = await requireOrgContext();
  await markAllNotificationsRead(ctx);
  revalidateInbox();
}

/** Persist the caller's notification preference matrix from the settings form. */
export async function updateNotificationPreferencesAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const updates: Array<{
      category: (typeof NOTIFICATION_CATEGORIES)[number];
      channel: (typeof NOTIFICATION_CHANNELS)[number];
      enabled: boolean;
    }> = [];
    for (const category of NOTIFICATION_CATEGORIES) {
      for (const channel of NOTIFICATION_CHANNELS) {
        if (!isPreferenceEditable(category, channel)) continue;
        updates.push({
          category,
          channel,
          enabled: formData.get(`pref:${category}:${channel}`) === 'on',
        });
      }
    }
    await updateNotificationPreferences(ctx, updates);
  } catch (error) {
    return actionError(error, 'No se pudieron guardar tus preferencias. Inténtalo de nuevo.');
  }
  revalidatePath('/notifications/preferences');
  return { status: 'success', message: 'Preferencias guardadas correctamente.' };
}

function readAudienceFromForm(formData: FormData): AnnouncementAudienceInput {
  const audienceType = text(formData, 'audienceType') || 'all';
  if (audienceType === 'roles') {
    return { roles: texts(formData, 'roles') as AnnouncementAudienceInput['roles'] };
  }
  if (audienceType === 'programs') {
    const programId = text(formData, 'programId').trim();
    return programId ? { programIds: [programId] } : {};
  }
  if (audienceType === 'members') {
    return { memberIds: texts(formData, 'memberIds') };
  }
  return { all: true };
}

/**
 * Single entry point for the staff announcement composer. The clicked button
 * submits `intent`:
 * - `preview`: resolves the audience and reports the recipient count (no writes);
 * - `draft`: saves the announcement as a draft;
 * - `send`: creates and immediately fans out the announcement.
 */
export async function announcementComposerAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const intent = text(formData, 'intent');
  const operation = intent === 'preview' || intent === 'draft' ? intent : 'send';
  try {
    const ctx = await requireOrgContext();
    const audienceParsed = announcementAudienceSchema.safeParse(readAudienceFromForm(formData));
    if (!audienceParsed.success) {
      return {
        status: 'error',
        message: 'Selecciona al menos un destinatario para el anuncio.',
        fieldErrors: zodFieldErrors(audienceParsed.error),
        intent: operation,
      };
    }
    const title = text(formData, 'title');
    const body = text(formData, 'body');

    if (operation === 'preview') {
      const preview = await previewAnnouncementAudience(ctx, { audience: audienceParsed.data });
      const count = preview.recipientCount;
      const list = preview.sampleNames.join(', ');
      return {
        status: 'success',
        intent: 'preview',
        recipientCount: count,
        previewNames: preview.sampleNames,
        message:
          count === 0
            ? 'La audiencia seleccionada no tiene destinatarios con cuenta en el club.'
            : `Se notificará a ${count} ${count === 1 ? 'persona' : 'personas'}${list ? `: ${list}${count > preview.sampleNames.length ? '…' : ''}` : ''}.`,
      };
    }

    const parsed = createAnnouncementSchema.safeParse({
      title,
      body,
      audience: audienceParsed.data,
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
        intent: operation,
      };
    }
    const draft = await createAnnouncement(ctx, parsed.data);
    if (operation === 'draft') {
      revalidatePath('/announcements');
      return {
        status: 'success',
        intent: 'draft',
        message: 'Borrador guardado correctamente.',
      };
    }
    const sent = await sendAnnouncement(ctx, draft.id);
    revalidatePath('/announcements');
    revalidatePath('/', 'layout');
    return {
      status: 'success',
      intent: 'send',
      recipientCount: sent.announcement.recipientCount,
      message: `Anuncio enviado a ${sent.announcement.recipientCount} ${sent.announcement.recipientCount === 1 ? 'destinatario' : 'destinatarios'}.`,
    };
  } catch (error) {
    return {
      ...actionError(error, 'No se pudo procesar el anuncio. Inténtalo de nuevo.'),
      intent: operation,
    };
  }
}

/** Send an existing draft announcement from the history list. */
export async function sendDraftAnnouncementAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const id = text(formData, 'announcementId');
    const result = await sendAnnouncement(ctx, id);
    revalidatePath('/announcements');
    revalidatePath('/', 'layout');
    return {
      status: 'success',
      intent: 'send',
      recipientCount: result.announcement.recipientCount,
      message: `Anuncio enviado a ${result.announcement.recipientCount} ${result.announcement.recipientCount === 1 ? 'destinatario' : 'destinatarios'}.`,
    };
  } catch (error) {
    return actionError(error, 'No se pudo enviar el anuncio. Inténtalo de nuevo.');
  }
}
