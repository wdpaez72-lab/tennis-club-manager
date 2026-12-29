/**
 * Magic-byte sniffing for uploaded attachments. The declared MIME type from
 * the browser is never trusted on its own: the stored bytes must start with a
 * valid signature for JPEG, PNG, WebP or PDF.
 */
export const ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type AttachmentMimeType = (typeof ATTACHMENT_MIME_TYPES)[number];

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let index = 0; index < length; index += 1) {
    const code = bytes[start + index];
    if (code === undefined) return '';
    out += String.fromCharCode(code);
  }
  return out;
}

/** Detect the real file type from the first bytes, or `null` when unsupported. */
export function detectAttachmentType(bytes: Uint8Array): AttachmentMimeType | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: "RIFF" .... "WEBP"
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  // PDF: "%PDF-"
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

/** True when the bytes actually match the declared attachment content type. */
export function matchesDeclaredAttachmentType(contentType: string, bytes: Uint8Array): boolean {
  return detectAttachmentType(bytes) === contentType;
}
