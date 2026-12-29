import { and, eq, sql } from 'drizzle-orm';
import { documentSequences } from '@/db/schema';
import type { Transaction } from '@/lib/db';

export const DOCUMENT_PREFIXES: Record<'invoice' | 'receipt', string> = {
  invoice: 'FAC',
  receipt: 'REC',
};

export type DocumentType = keyof typeof DOCUMENT_PREFIXES;

/**
 * Allocate the next sequential document number for an organization.
 * Uses an atomic upsert (`INSERT … ON CONFLICT DO UPDATE … RETURNING`) on the
 * `(organization_id, type)` counter so concurrent transactions always receive
 * distinct, gapless-per-organization numbers. Call inside the same transaction
 * as the document insert so a rollback also rolls back the counter step.
 */
export async function allocateDocumentNumber(
  tx: Transaction,
  organizationId: string,
  type: DocumentType,
  prefix: string = DOCUMENT_PREFIXES[type],
): Promise<{ number: string; sequence: number }> {
  const rows = await tx
    .insert(documentSequences)
    .values({
      organizationId,
      type,
      prefix,
      nextNumber: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [documentSequences.organizationId, documentSequences.type],
      set: {
        nextNumber: sql`${documentSequences.nextNumber} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ nextNumber: documentSequences.nextNumber, prefix: documentSequences.prefix });

  const row = rows[0];
  if (!row) throw new Error('No se pudo asignar el consecutivo del documento.');
  // The upsert inserted/updated `next_number` to the value AFTER this document,
  // so the allocated sequence is one less.
  const sequence = row.nextNumber - 1;
  return { number: `${row.prefix}-${String(sequence).padStart(6, '0')}`, sequence };
}

/** Read the next number without consuming it (for previews/tests). */
export async function peekNextNumber(
  tx: Transaction,
  organizationId: string,
  type: DocumentType,
): Promise<string> {
  const [row] = await tx
    .select()
    .from(documentSequences)
    .where(
      and(eq(documentSequences.organizationId, organizationId), eq(documentSequences.type, type)),
    )
    .limit(1);
  const prefix = row?.prefix ?? DOCUMENT_PREFIXES[type];
  const next = row?.nextNumber ?? 1;
  return `${prefix}-${String(next).padStart(6, '0')}`;
}
