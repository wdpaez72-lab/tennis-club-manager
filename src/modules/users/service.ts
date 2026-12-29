import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { members, roles, userRoles, users } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ConflictError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { logAudit } from '@/modules/audit/service';
import { isRoleKey, type RoleKey } from '@/modules/auth/permissions';
import { assignRoleSchema } from '@/modules/invitations/validation';
import { requirePermission, type OrgContext } from '@/modules/organizations/context';

type UsersActor = Pick<OrgContext, 'organizationId' | 'roles' | 'permissions'> & {
  user: Pick<OrgContext['user'], 'id'>;
};

export interface OrganizationUser {
  id: string;
  name: string;
  email: string;
  locale: string;
  roles: RoleKey[];
  memberId: string | null;
  isSelf: boolean;
  createdAt: Date;
}

/**
 * Users holding at least one role in the current organization, with their
 * organization-scoped roles. Requires `users:manage` (admin, club manager).
 */
export async function listOrganizationUsers(
  ctx: UsersActor,
  executor: DbExecutor = getDb(),
): Promise<OrganizationUser[]> {
  requirePermission(ctx, 'users:manage');

  const rows = await executor
    .select({
      user: {
        id: users.id,
        name: users.name,
        email: users.email,
        locale: users.locale,
        createdAt: users.createdAt,
      },
      roleKey: roles.key,
    })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(eq(userRoles.organizationId, ctx.organizationId))
    .orderBy(asc(users.name), asc(users.email), asc(roles.key));

  const byUser = new Map<string, OrganizationUser>();
  for (const row of rows) {
    let entry = byUser.get(row.user.id);
    if (!entry) {
      entry = {
        id: row.user.id,
        name: row.user.name,
        email: row.user.email,
        locale: row.user.locale,
        roles: [],
        memberId: null,
        isSelf: row.user.id === ctx.user.id,
        createdAt: row.user.createdAt,
      };
      byUser.set(row.user.id, entry);
    }
    if (isRoleKey(row.roleKey) && !entry.roles.includes(row.roleKey)) {
      entry.roles.push(row.roleKey);
    }
  }

  const ids = [...byUser.keys()];
  if (ids.length > 0) {
    const profileRows = await executor
      .select({ userId: members.userId, memberId: members.id })
      .from(members)
      .where(and(eq(members.organizationId, ctx.organizationId), inArray(members.userId, ids)));
    for (const profile of profileRows) {
      if (!profile.userId) continue;
      const entry = byUser.get(profile.userId);
      if (entry) entry.memberId = profile.memberId;
    }
  }

  return [...byUser.values()].map((entry) => ({
    ...entry,
    roles: [...entry.roles].sort(),
  }));
}

async function loadOrganizationUser(
  executor: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<{ id: string; name: string; email: string }> {
  const [row] = await executor
    .select({ user: { id: users.id, name: users.name, email: users.email } })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(eq(userRoles.organizationId, organizationId), eq(userRoles.userId, userId)))
    .limit(1);
  if (!row) throw new NotFoundError('No se encontró el usuario en el club.');
  return row.user;
}

async function rolesOfUser(
  executor: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<RoleKey[]> {
  const rows = await executor
    .select({ key: roles.key })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .where(and(eq(userRoles.organizationId, organizationId), eq(userRoles.userId, userId)))
    .orderBy(asc(roles.key));
  return rows.map((row) => row.key).filter(isRoleKey);
}

/**
 * Assign an organization role to an existing member of the organization.
 * Requires `roles:assign`. Idempotent; writes an audit entry when it changes.
 */
export async function assignUserRole(
  ctx: UsersActor,
  input: { userId: string; roleKey: string },
): Promise<{ userId: string; roleKey: RoleKey; assigned: boolean; roles: RoleKey[] }> {
  requirePermission(ctx, 'roles:assign');
  const parsed = assignRoleSchema.parse({ roleKey: input.roleKey });
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (!userId) throw new NotFoundError('No se encontró el usuario en el club.');

  return getDb().transaction(async (tx) => {
    const user = await loadOrganizationUser(tx, ctx.organizationId, userId);
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.key, parsed.roleKey)))
      .limit(1);
    if (!role) throw new NotFoundError('No se encontró el rol solicitado en el club.');

    const inserted = await tx
      .insert(userRoles)
      .values({ organizationId: ctx.organizationId, userId, roleId: role.id })
      .onConflictDoNothing()
      .returning({ id: userRoles.id });

    const assigned = inserted.length > 0;
    if (assigned) {
      await logAudit(
        ctx,
        'role.assign',
        { type: 'user', id: userId },
        { after: { userId, email: user.email, roleKey: parsed.roleKey } },
        tx,
      );
    }
    return {
      userId,
      roleKey: parsed.roleKey,
      assigned,
      roles: await rolesOfUser(tx, ctx.organizationId, userId),
    };
  });
}

/**
 * Remove an organization role from a user. Requires `roles:assign`. Removing
 * the last `admin` assignment in the organization is rejected so the club can
 * never lock itself out. Returns `{ code: 'LAST_ADMIN' }` details on conflict.
 */
export async function removeUserRole(
  ctx: UsersActor,
  input: { userId: string; roleKey: string },
): Promise<{ userId: string; roleKey: RoleKey; removed: boolean; roles: RoleKey[] }> {
  requirePermission(ctx, 'roles:assign');
  const parsed = assignRoleSchema.parse({ roleKey: input.roleKey });
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (!userId) throw new NotFoundError('No se encontró el usuario en el club.');

  return getDb().transaction(async (tx) => {
    const user = await loadOrganizationUser(tx, ctx.organizationId, userId);
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.key, parsed.roleKey)))
      .limit(1);
    if (!role) throw new NotFoundError('No se encontró el rol solicitado en el club.');

    const [assignment] = await tx
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(
        and(
          eq(userRoles.organizationId, ctx.organizationId),
          eq(userRoles.userId, userId),
          eq(userRoles.roleId, role.id),
        ),
      )
      .limit(1)
      .for('update');
    if (!assignment) {
      throw new NotFoundError('El usuario no tiene ese rol en el club.');
    }

    if (parsed.roleKey === 'admin') {
      // Serialize admin removals on the admin role row so two concurrent
      // requests cannot both observe "2 admins" and remove both.
      await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.key, 'admin')))
        .limit(1)
        .for('update');
      const [admins] = await tx
        .select({ value: count() })
        .from(userRoles)
        .innerJoin(
          roles,
          and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
        )
        .where(and(eq(userRoles.organizationId, ctx.organizationId), eq(roles.key, 'admin')));
      if (Number(admins?.value ?? 0) <= 1) {
        throw new ConflictError('No se puede quitar el último administrador del club.', {
          reason: 'LAST_ADMIN',
        });
      }
    }

    await tx
      .delete(userRoles)
      .where(
        and(
          eq(userRoles.organizationId, ctx.organizationId),
          eq(userRoles.userId, userId),
          eq(userRoles.roleId, role.id),
        ),
      );

    await logAudit(
      ctx,
      'role.remove',
      { type: 'user', id: userId },
      { before: { userId, email: user.email, roleKey: parsed.roleKey } },
      tx,
    );

    return {
      userId,
      roleKey: parsed.roleKey,
      removed: true,
      roles: await rolesOfUser(tx, ctx.organizationId, userId),
    };
  });
}

/** True when the context is allowed to manage user roles (UI helper). */
export function canAssignRoles(ctx: Pick<OrgContext, 'permissions'>): boolean {
  return ctx.permissions.includes('roles:assign');
}

export function assertCanAssignRoles(ctx: UsersActor): void {
  if (!canAssignRoles(ctx)) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'roles:assign' },
    });
  }
}
