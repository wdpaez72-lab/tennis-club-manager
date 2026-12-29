/**
 * CSV helpers (RFC 4180 escaping + UTF-8 BOM so Excel opens Spanish accents
 * correctly). Used by financial report export endpoints.
 */

export const UTF8_BOM = '\uFEFF';

export type CsvCell = string | number | boolean | null | undefined;

/** Escape one CSV field: always quote strings containing separators, quotes or new lines. */
export function escapeCsvValue(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' ? value : String(value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export interface CsvOptions {
  /** Prefix the UTF-8 BOM (default true, intended for Excel). */
  bom?: boolean;
  /** Line ending, defaults to CRLF as recommended by RFC 4180. */
  eol?: '\r\n' | '\n';
}

/** Serialize rows into CSV text; the first row is typically the header. */
export function toCsv(rows: readonly (readonly CsvCell[])[], options: CsvOptions = {}): string {
  const eol = options.eol ?? '\r\n';
  const body = rows.map((row) => row.map(escapeCsvValue).join(',')).join(eol);
  const prefix = (options.bom ?? true) ? UTF8_BOM : '';
  return `${prefix}${body}${rows.length > 0 ? eol : ''}`;
}

/** Build a CSV Response with an attachment filename. */
export function csvResponse(csv: string, fileName: string): Response {
  return new Response(csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName.replace(/["\r\n]/g, '_')}"`,
      'cache-control': 'private, no-store',
    },
  });
}
