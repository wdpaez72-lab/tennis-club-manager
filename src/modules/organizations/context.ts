import { cache } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { organizationSettings, organizations, roles, userRoles } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '@/lib/errors';
import { getAuth } from '@/modules/auth/auth';
import {
  getPermissionsForRoles,
  hasPermission,
  isRoleKey,
  type Permission,
  type RoleKey,
} from '@/modules/auth/permissions';

export type Organization = typeof organizations.$inferSelect;
export type OrganizationSettings = typeof organizationSettings.$inferSelect;

export interface DefaultOrganization {
  organization: Organization;
  settings: OrganizationSettings;
}

export interface OrgUser {
  id: string;
  name: string;
  email: string;
  locale: string;
}

/**
 * Resolved tenant context for an authenticated request. Services receive this
 * object (or at least its `organizationId`) and must scope every tenant-owned
 * query by `organizationId` — never by a value supplied by the client.
 */
export interface OrgContext {
  organizationId: string;
  organization: { id: string; name: string; slug: string };
  settings: OrganizationSettings;
  user: OrgUser;
  roles: RoleKey[];
  permissions: Permission[];
  sessionId: string;
}

interface SessionLike {
  user: { id: string; name: string; email: string; locale?: string | null };
  session: { id: string };
}

/** Load an organization and its 1:1 settings by slug. */
export async function getOrganizationBySlug(
  slug: string,
  executor: DbExecutor = getDb(),
): Promise<DefaultOrganization> {
  const [row] = await executor
    .select({ organization: organizations, settings: organizationSettings })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(eq(organizations.slug, slug))
    .limit(1);

  if (!row) {
    throw new NotFoundError(
      `La organización "${slug}" no está configurada. Ejecuta "npm run db:seed" para inicializarla.`,
    );
  }
  return row;
}

/**
 * The single seeded organization used by v1. Public flows (e.g. login
 * branding) use this; multi-club activation will resolve the tenant from the
 * session/request instead.
 */
export async function getDefaultOrganization(
  executor: DbExecutor = getDb(),
): Promise<DefaultOrganization> {
  return getOrganizationBySlug(getServerEnv().DEFAULT_ORGANIZATION_SLUG, executor);
}

/**
 * Role keys held by `userId` inside ONE organization. Both the assignment and
 * the role row must belong to `organizationId`, so a role granted in another
 * club can never leak into this context.
 */
export async function getUserRolesInOrganization(
  userId: string,
  organizationId: string,
  executor: DbExecutor = getDb(),
): Promise<RoleKey[]> {
  const rows = await executor
    .select({ key: roles.key })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .where(and(eq(userRoles.userId, userId), eq(userRoles.organizationId, organizationId)))
    .orderBy(asc(roles.key));

  return rows.map((row) => row.key).filter(isRoleKey);
}

/** Build a full organization context from an authenticated Better Auth session. */
export async function buildOrgContext(
  session: SessionLike,
  executor: DbExecutor = getDb(),
): Promise<OrgContext> {
  const { organization, settings } = await getDefaultOrganization(executor);
  const roleKeys = await getUserRolesInOrganization(session.user.id, organization.id, executor);

  if (roleKeys.length === 0) {
    throw new ForbiddenError(
      'Tu cuenta no tiene un rol asignado en este club. Contacta a la administración.',
      { code: 'NO_ORGANIZATION_ACCESS' },
    );
  }

  return {
    organizationId: organization.id,
    organization: {
      id: organization.id,
      name: settings.name || organization.name,
      slug: organization.slug,
    },
    settings,
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      locale: session.user.locale ?? settings.locale,
    },
    roles: roleKeys,
    permissions: getPermissionsForRoles(roleKeys),
    sessionId: session.session.id,
  };
}

/**
 * Server Component / Server Action entry point: resolves the session from the
 * incoming request and builds the organization context. Throws
 * UnauthorizedError (401) or ForbiddenError (403) when access is not allowed.
 */
export const requireOrgContext = cache(async (): Promise<OrgContext> => {
  const { headers } = await import('next/headers');
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) throw new UnauthorizedError();
  return buildOrgContext(session);
});

/** Route-handler entry point: resolves the context from an explicit Request (cookie or bearer). */
export async function resolveOrgContextFromRequest(request: Request): Promise<OrgContext> {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) throw new UnauthorizedError();
  return buildOrgContext(session);
}

/** Enforce a permission on the resolved context; throws ForbiddenError (403). */
export function requirePermission(
  ctx: Pick<OrgContext, 'roles' | 'permissions'>,
  permission: Permission,
): void {
  const allowed = ctx.permissions.includes(permission) || hasPermission(ctx.roles, permission);
  if (!allowed) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission },
    });
  }
}
