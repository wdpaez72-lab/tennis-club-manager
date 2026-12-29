import { eq } from 'drizzle-orm';
import { attachments } from '@/db/schema';
import { getDb } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { getLocalStorageSigningSecret, getStorage, verifyLocalSignature } from '@/modules/storage';

export const dynamic = 'force-dynamic';

function textResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * Signed local-storage download endpoint used by the local filesystem adapter
 * in development and tests. Production uses S3-compatible signed URLs and
 * never reaches this route. Access requires a valid, unexpired HMAC signature.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ key: string[] }> },
): Promise<Response> {
  const env = getServerEnv();
  if (env.STORAGE_DRIVER !== 'local') {
    return textResponse('No disponible.', 404);
  }
  const { key: segments } = await context.params;
  const key = (segments ?? []).map((segment) => decodeURIComponent(segment)).join('/');
  const url = new URL(request.url);
  const expires = Number.parseInt(url.searchParams.get('expires') ?? '', 10);
  const signature = url.searchParams.get('signature') ?? '';
  if (
    !key ||
    !signature ||
    !verifyLocalSignature({
      secret: getLocalStorageSigningSecret(),
      key,
      expires,
      signature,
    })
  ) {
    return textResponse('Enlace no válido o vencido.', 403);
  }

  let attachment: { fileName: string; contentType: string; storageKey: string } | undefined;
  try {
    const rows = await getDb()
      .select({
        fileName: attachments.fileName,
        contentType: attachments.contentType,
        storageKey: attachments.storageKey,
      })
      .from(attachments)
      .where(eq(attachments.storageKey, key))
      .limit(1);
    attachment = rows[0];
  } catch (error) {
    console.error('[storage] Failed to load attachment metadata', error);
    return textResponse('No disponible.', 500);
  }
  if (!attachment) return textResponse('Archivo no encontrado.', 404);

  try {
    const data = await getStorage().get(key);
    const safeName = attachment.fileName.replace(/["\\\r\n]/g, '_');
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'content-type': attachment.contentType,
        'content-length': String(data.byteLength),
        'content-disposition': `inline; filename="${safeName}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      return textResponse('Archivo no encontrado.', 404);
    }
    console.error('[storage] Failed to stream attachment', error);
    return textResponse('No disponible.', 500);
  }
}
