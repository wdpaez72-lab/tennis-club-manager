import { and, asc, eq } from 'drizzle-orm';
import { members, roles, userRoles, users } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid } from '@/lib/validation';
import { hasClubWideMemberScope } from '@/modules/members/service';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';

/** Scheduling services share the billing actor shape (full OrgContext or worker system actor). */
export type SchedulingActor = BillingActor;

export function isClubWide(ctx: SchedulingActor): boolean {
  return hasClubWideMemberScope(ctx as never);
}

export function requireSchedulingStaff(
  ctx: SchedulingActor,
  permission: Parameters<typeof requireStaffPermission>[1],
): void {
  requireStaffPermission(ctx, permission);
}

export function canOverridePolicy(ctx: SchedulingActor): boolean {
  return isClubWide(ctx) && ctx.permissions.includes('bookings:override');
}

export interface CoachOption {
  id: string;
  name: string;
  email: string;
}

/** Users holding the `coach` role in this organization (for selects/filters). */
export async function listCoaches(
  organizationId: string,
  executor: DbExecutor = getDb(),
): Promise<CoachOption[]> {
  const rows = await executor
    .select({ id: users.id, name: users.name, email: users.email })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(
      and(
        eq(userRoles.organizationId, organizationId),
        eq(roles.organizationId, organizationId),
        eq(roles.key, 'coach'),
      ),
    )
    .orderBy(asc(users.name));
  return rows;
}

export async function findMemberRow(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<typeof members.$inferSelect | null> {
  if (!isUuid(memberId)) return null;
  const [row] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

/**
 * Resolve the member a member-scoped actor is acting on: the requested member
 * (own profile or a linked junior) or, when omitted, the actor's own member
 * profile. Club-wide staff may act on any member in the organization.
 */
export async function resolveActingMember(
  ctx: SchedulingActor,
  requestedMemberId: string | null | undefined,
  executor: DbExecutor = getDb(),
): Promise<typeof members.$inferSelect> {
  const clubWide = isClubWide(ctx);
  let memberId = requestedMemberId ?? null;
  if (!memberId) {
    if (ctx.user.id) {
      const [own] = await executor
        .select()
        .from(members)
        .where(and(eq(members.organizationId, ctx.organizationId), eq(members.userId, ctx.user.id)))
        .limit(1);
      if (own) {
        memberId = own.id;
      } else if (!clubWide) {
        const scope = await resolveOwnScopeMemberIds(ctx, executor);
        memberId = scope[0] ?? null;
      }
    }
    if (!memberId) {
      throw new ValidationError('Selecciona un miembro.', [
        { path: 'memberId', message: 'Selecciona un miembro.' },
      ]);
    }
  }
  const member = await findMemberRow(executor, ctx.organizationId, memberId);
  if (!member) {
    if (clubWide) {
      throw new ValidationError('El miembro seleccionado no existe.', [
        { path: 'memberId', message: 'El miembro seleccionado no existe.' },
      ]);
    }
    throw new NotFoundError('No se encontró el miembro solicitado.');
  }
  if (!clubWide) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(member.id)) {
      // Out-of-scope members are reported as not found to avoid leaking existence.
      throw new NotFoundError('No se encontró el miembro solicitado.');
    }
  }
  return member;
}

/** True when `ctx` may act on the given member (club-wide staff or own scope). */
export async function memberInScope(
  ctx: SchedulingActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<boolean> {
  if (isClubWide(ctx)) return true;
  const scope = await resolveOwnScopeMemberIds(ctx, executor);
  return scope.includes(memberId);
}

export function forbidden(permission?: string): ForbiddenError {
  return new ForbiddenError('No tienes permisos para realizar esta acción.', {
    code: 'FORBIDDEN',
    details: permission ? { permission } : undefined,
  });
}
