import { ForbiddenError } from '@/lib/errors';
import type { Permission } from '@/modules/auth/permissions';
import { hasClubWideMemberScope, type MemberActor } from '@/modules/members/service';
import type { OrgContext } from '@/modules/organizations/context';

/**
 * Actor accepted by membership billing services. A full `OrgContext` satisfies
 * it; the background worker builds an equivalent system actor for its
 * organization (no HTTP session, `user.id` is null so rows record no user).
 */
export type BillingActor = Pick<
  OrgContext,
  'organizationId' | 'organization' | 'settings' | 'roles' | 'permissions'
> & {
  user: { id: string | null; name: string; email: string; locale: string };
};

/**
 * Enforce a billing permission that is only meaningful for club-wide staff.
 * Members/coaches (own-scope roles) can never hold billing management keys, and
 * even if the catalog changes the club-wide scope check keeps tenant data safe.
 */
export function requireStaffPermission(ctx: BillingActor, permission: Permission): void {
  if (!ctx.permissions.includes(permission) || !hasClubWideMemberScope(ctx as MemberActor)) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission },
    });
  }
}

export function isClubWideBillingActor(ctx: BillingActor): boolean {
  return hasClubWideMemberScope(ctx as MemberActor);
}
