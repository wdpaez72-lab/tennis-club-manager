import { z } from 'zod';
import { ROLE_KEYS, type RoleKey } from '@/modules/auth/permissions';

/** Roles that may be granted through a staff invitation (not the `member` role). */
export const STAFF_INVITE_ROLES = [
  'admin',
  'club_manager',
  'front_desk',
  'finance',
  'coach',
] as const;
export type StaffInviteRole = (typeof STAFF_INVITE_ROLES)[number];

/** Roles that require `roles:assign` to invite (only administrators may grant admin). */
export const PRIVILEGED_INVITE_ROLES: readonly StaffInviteRole[] = ['admin'];

export const INVITATION_KINDS = ['member', 'guardian', 'staff'] as const;
export type InvitationKind = (typeof INVITATION_KINDS)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

const emptyToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
};

const emailField = z.preprocess((value) => {
  const normalized = emptyToNull(value);
  return typeof normalized === 'string' ? normalized.toLowerCase() : normalized;
}, z.email('Ingresa un correo electrónico válido.').max(254));

const optionalEmailField = z.preprocess(
  (value) => {
    const normalized = emptyToNull(value);
    return typeof normalized === 'string' ? normalized.toLowerCase() : normalized;
  },
  z.union([z.email('Ingresa un correo electrónico válido.').max(254), z.null()]),
);

export const relationshipSchema = z
  .string({ error: 'Ingresa el parentesco o relación.' })
  .trim()
  .min(2, 'Ingresa el parentesco o relación (mínimo 2 caracteres).')
  .max(60, 'El parentesco es demasiado largo.');

export const createMemberInvitationSchema = z.object({
  memberId: z.uuid('Selecciona un miembro válido.'),
  email: optionalEmailField.optional(),
});

export const createGuardianInvitationSchema = z.object({
  memberId: z.uuid('Selecciona un miembro válido.'),
  email: emailField,
  relationship: relationshipSchema,
});

export const createStaffInvitationSchema = z.object({
  email: emailField,
  roleKey: z.enum(STAFF_INVITE_ROLES, { error: 'Selecciona un rol válido para el personal.' }),
});

/** Generic POST /invitations payload (also used by the staff invitation forms). */
export const createInvitationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('member'),
    memberId: z.uuid('Selecciona un miembro válido.'),
    email: optionalEmailField.optional(),
  }),
  z.object({
    kind: z.literal('guardian'),
    memberId: z.uuid('Selecciona un miembro válido.'),
    email: emailField,
    relationship: relationshipSchema,
  }),
  z.object({
    kind: z.literal('staff'),
    email: emailField,
    roleKey: z.enum(STAFF_INVITE_ROLES, { error: 'Selecciona un rol válido para el personal.' }),
  }),
]);
export type CreateInvitationInput = z.input<typeof createInvitationSchema>;
export type CreateInvitationData = z.output<typeof createInvitationSchema>;

export const resendInvitationSchema = z.object({
  invitationId: z.uuid('Selecciona una invitación válida.'),
});

export const acceptInvitationSchema = z.object({
  name: z
    .string({ error: 'Ingresa tu nombre completo.' })
    .trim()
    .min(2, 'Ingresa tu nombre completo.')
    .max(120, 'El nombre es demasiado largo.'),
  password: z
    .string({ error: 'Ingresa una contraseña.' })
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(128, 'La contraseña es demasiado larga.'),
});
export type AcceptInvitationInput = z.input<typeof acceptInvitationSchema>;
export type AcceptInvitationData = z.output<typeof acceptInvitationSchema>;

export const listInvitationsQuerySchema = z.object({
  status: z.enum(INVITATION_STATUSES).optional(),
  kind: z.enum(INVITATION_KINDS).optional(),
  q: z.string().trim().max(120).optional(),
});
export type ListInvitationsQuery = z.infer<typeof listInvitationsQuerySchema>;

export const assignRoleSchema = z.object({
  roleKey: z.enum(ROLE_KEYS, { error: 'Selecciona un rol válido.' }),
});

export function isStaffInviteRole(value: string): value is StaffInviteRole {
  return (STAFF_INVITE_ROLES as readonly string[]).includes(value);
}

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}
