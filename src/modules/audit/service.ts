import { auditLogs } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';

/** Minimal actor/tenant shape needed to write an audit entry. `user` is null for background jobs. */
export interface AuditContext {
  organizationId: string;
  user: { id: string | null } | null;
}

export interface AuditEntity {
  type: string;
  id?: string | null;
}

/**
 * Append an entry to the audit log. Sensitive actions (role changes,
 * discounts, refunds/payment voids, invoice edits, blocks/overrides) must call
 * this inside the same transaction as the mutation. `organizationId` always
 * comes from the resolved context, never from caller-supplied input.
 */
export async function logAudit(
  ctx: AuditContext,
  action: string,
  entity: AuditEntity,
  diff?: Record<string, unknown> | null,
  executor: DbExecutor = getDb(),
) {
  const [entry] = await executor
    .insert(auditLogs)
    .values({
      organizationId: ctx.organizationId,
      actorUserId: ctx.user?.id ?? null,
      action,
      entityType: entity.type,
      entityId: entity.id ?? null,
      diff: diff ?? null,
    })
    .returning();

  if (!entry) {
    throw new Error('No se pudo registrar la entrada de auditoría.');
  }
  return entry;
}
