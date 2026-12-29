import { apiSuccess, parseJsonBody, parseWithSchema, withApiHandler } from '@/lib/api';
import { ValidationError } from '@/lib/errors';
import { assignRoleSchema } from '@/modules/invitations/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { assignUserRole, removeUserRole } from '@/modules/users/service';

export const dynamic = 'force-dynamic';

interface UserRolesContext {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/users/:id/roles — assign an organization role (requires `roles:assign`). */
export const POST = withApiHandler<UserRolesContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await parseJsonBody(request, assignRoleSchema);
  const result = await assignUserRole(ctx, { userId: id, roleKey: body.roleKey });
  return apiSuccess(result);
});

/**
 * DELETE /api/v1/users/:id/roles?roleKey=admin — remove an organization role.
 * `roleKey` may be sent as a query parameter or as a JSON body. The last
 * administrator of the organization cannot be removed (409 LAST_ADMIN).
 */
export const DELETE = withApiHandler<UserRolesContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  let roleKey = new URL(request.url).searchParams.get('roleKey');
  if (!roleKey) {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ValidationError('Indica el rol que deseas quitar (roleKey).', [
        { path: 'roleKey', message: 'Indica el rol que deseas quitar.' },
      ]);
    }
    const parsed = parseWithSchema(assignRoleSchema, body);
    roleKey = parsed.roleKey;
  } else {
    roleKey = parseWithSchema(assignRoleSchema, { roleKey }).roleKey;
  }
  const result = await removeUserRole(ctx, { userId: id, roleKey });
  return apiSuccess(result);
});
