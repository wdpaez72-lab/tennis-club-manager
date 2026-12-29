import { and, eq } from 'drizzle-orm';
import { attachments } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { matchesDeclaredAttachmentType } from '@/lib/file-signatures';
import { isUuid } from '@/lib/validation';
import { assertSafeStorageKey } from './keys';
import { getStorage, type SignedUrlOptions } from './index';

export type Attachment = typeof attachments.$inferSelect;

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** Phase 1 attachments are member photos and supporting documents. */
export const ALLOWED_ATTACHMENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export interface AttachmentActor {
  organizationId: string;
  user: { id: string };
}

function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'archivo';
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[_.]+/, '')
    .slice(-80);
  return cleaned || 'archivo';
}

/**
 * Validate and store an attachment: bytes go to the configured storage
 * adapter, metadata goes to `attachments` scoped to the actor's organization.
 */
export async function uploadAttachment(
  ctx: AttachmentActor,
  input: { fileName: string; contentType: string; data: Uint8Array },
): Promise<Attachment> {
  const contentType = input.contentType.trim().toLowerCase();
  if (!(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(contentType)) {
    throw new ValidationError('El tipo de archivo no está permitido.', [
      { path: 'contentType', message: 'Usa una imagen JPG, PNG, WebP o un PDF.' },
    ]);
  }
  if (input.data.byteLength === 0) {
    throw new ValidationError('El archivo está vacío.', [
      { path: 'file', message: 'Selecciona un archivo válido.' },
    ]);
  }
  if (input.data.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new ValidationError('El archivo supera el tamaño máximo permitido (5 MB).', [
      { path: 'file', message: 'El archivo no puede superar 5 MB.' },
    ]);
  }
  // Never trust the browser-declared MIME type alone: the bytes must start
  // with the signature of the declared format (JPEG/PNG/WebP/PDF).
  if (!matchesDeclaredAttachmentType(contentType, input.data)) {
    throw new ValidationError('El contenido del archivo no coincide con el tipo declarado.', [
      { path: 'file', message: 'Sube un archivo JPG, PNG, WebP o PDF válido.' },
    ]);
  }

  const fileName = sanitizeFileName(input.fileName || 'archivo');
  const now = new Date();
  const storageKey = `orgs/${ctx.organizationId}/${now.getUTCFullYear()}/${crypto.randomUUID()}-${fileName}`;
  assertSafeStorageKey(storageKey);

  const storage = getStorage();
  await storage.put(storageKey, input.data, contentType);

  try {
    const [row] = await getDb()
      .insert(attachments)
      .values({
        organizationId: ctx.organizationId,
        storageKey,
        fileName,
        contentType,
        sizeBytes: input.data.byteLength,
        uploadedByUserId: ctx.user.id,
        createdAt: now,
      })
      .returning();
    if (!row) throw new Error('No se pudo registrar el archivo adjunto.');
    return row;
  } catch (error) {
    try {
      await storage.delete(storageKey);
    } catch (cleanupError) {
      console.error('[storage] Failed to remove orphaned object after DB error', cleanupError);
    }
    throw error;
  }
}

/** Fetch attachment metadata scoped to the organization (never by key alone). */
export async function getAttachment(
  organizationId: string,
  attachmentId: string,
  executor: DbExecutor = getDb(),
): Promise<Attachment> {
  if (!isUuid(attachmentId)) throw new NotFoundError('No se encontró el archivo adjunto.');
  const [row] = await executor
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.organizationId, organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError('No se encontró el archivo adjunto.');
  return row;
}

/** Time-limited download URL for an attachment in the actor's organization. */
export async function getAttachmentSignedUrl(
  ctx: Pick<AttachmentActor, 'organizationId'>,
  attachmentId: string,
  options: SignedUrlOptions = {},
): Promise<{ url: string; attachment: Attachment }> {
  const attachment = await getAttachment(ctx.organizationId, attachmentId);
  const url = await getStorage().getSignedUrl(attachment.storageKey, {
    expiresInSeconds: options.expiresInSeconds ?? 900,
    downloadFileName: options.downloadFileName,
  });
  return { url, attachment };
}

/** Delete attachment metadata and its stored object (best effort for the blob). */
export async function deleteAttachment(ctx: AttachmentActor, attachmentId: string): Promise<void> {
  const attachment = await getAttachment(ctx.organizationId, attachmentId);
  await getDb()
    .delete(attachments)
    .where(
      and(eq(attachments.id, attachment.id), eq(attachments.organizationId, ctx.organizationId)),
    );
  try {
    await getStorage().delete(attachment.storageKey);
  } catch (error) {
    console.error('[storage] Failed to delete stored object', error);
  }
}
