import { and, eq, sql } from 'drizzle-orm';
import { members } from '@/db/schema';
import type { DbExecutor, Transaction } from '@/lib/db';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid } from '@/lib/validation';
import type { BillingActor } from '@/modules/memberships/access';

/** Escape `%`, `_` and `\` for a literal ILIKE match (PostgreSQL default escape). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function fullName(member: { firstName: string; lastName: string }): string {
  return `${member.firstName} ${member.lastName}`.trim();
}

/**
 * Serialize every operation that allocates payments or applies account credit
 * for one member. Taking this transaction-scoped advisory lock first gives a
 * deterministic lock order (member → invoices → sequences) and prevents two
 * concurrent requests from spending the same account credit twice.
 */
export async function lockMemberFinance(tx: Transaction, memberId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('member_finance'), hashtext(${memberId}))`,
  );
}

export async function lockBillingRun(tx: Transaction, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('billing_run'), hashtext(${organizationId}))`,
  );
}

export async function lockSubscriptionStatus(
  tx: Transaction,
  organizationId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('subscription_status'), hashtext(${organizationId}))`,
  );
}

export type MemberRow = typeof members.$inferSelect;

export async function loadMemberOrThrow(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
  field = 'memberId',
): Promise<MemberRow> {
  if (!isUuid(memberId)) {
    throw new ValidationError('El miembro seleccionado no existe.', [
      { path: field, message: 'El miembro seleccionado no existe.' },
    ]);
  }
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  if (!member) {
    throw new ValidationError('El miembro seleccionado no existe.', [
      { path: field, message: 'El miembro seleccionado no existe.' },
    ]);
  }
  return member;
}

export async function loadMemberOrNotFound(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
  message = 'No se encontró el miembro solicitado.',
): Promise<MemberRow> {
  if (!isUuid(memberId)) throw new NotFoundError(message);
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  if (!member) throw new NotFoundError(message);
  return member;
}

/**
 * Member ids a non-club-wide actor may see in billing data: their own member
 * profile plus juniors linked as guardian. Empty for accounts without a scope.
 */
export async function resolveOwnScopeMemberIds(
  ctx: Pick<BillingActor, 'organizationId' | 'user'>,
  executor: DbExecutor,
): Promise<string[]> {
  if (!ctx.user.id) return [];
  const [own] = await executor
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, ctx.organizationId), eq(members.userId, ctx.user.id)))
    .limit(1);

  const juniors = await executor.execute(
    sql`select distinct ${members.id} as id
        from member_guardians
        inner join members on members.id = member_guardians.member_id
          and members.organization_id = member_guardians.organization_id
        where member_guardians.organization_id = ${ctx.organizationId}
          and member_guardians.guardian_user_id = ${ctx.user.id}`,
  );

  const ids = new Set<string>();
  if (own) ids.add(own.id);
  for (const row of juniors.rows as Array<{ id: string }>) {
    if (row.id) ids.add(row.id);
  }
  return [...ids];
}
