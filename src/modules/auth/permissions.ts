/**
 * Permission catalog and role → permission map (DESIGN.md §3).
 *
 * A user can hold several roles in an organization; effective permissions
 * are the union of their roles. Capabilities are interpreted within the
 * holder's data scope: members act on themselves and linked juniors, coaches
 * on students in their sessions, staff on the whole club.
 *
 * The map is deliberately data-only so UI code, services, seeds and tests
 * share one source of truth. Authorization is always enforced server-side.
 */
export const PERMISSIONS = [
  // General
  'dashboard:view',
  // Club settings & role assignment
  'settings:view',
  'settings:manage',
  'roles:view',
  'roles:assign',
  // Users & invitations
  'users:manage',
  'invitations:invite_staff',
  'invitations:invite_members',
  // Member profiles & guardians
  'members:view',
  'members:view_medical',
  'members:view_billing',
  'members:manage',
  'guardians:manage',
  // Membership plans & subscriptions
  'plans:view',
  'plans:manage',
  'subscriptions:view',
  'subscriptions:assign',
  'subscriptions:manage',
  'discounts:manage',
  // Classes & events
  'classes:view',
  'classes:manage',
  'classes:manage_own',
  'enrollments:manage',
  'enrollments:self',
  'waitlist:join',
  // Court calendar & bookings
  'bookings:view',
  'bookings:manage',
  'bookings:book_for_members',
  'bookings:self',
  'bookings:override',
  'bookings:block',
  // Charges, invoices, discounts & payments
  'charges:view',
  'charges:manage',
  'invoices:view',
  'invoices:manage',
  'invoices:pay',
  'payments:record',
  'payments:reconcile',
  // Expenses & financial reports
  'expenses:view',
  'expenses:manage',
  'reports:view',
  // Announcements & notification preferences
  'announcements:send',
  'notifications:manage_own',
  // Audit trail
  'audit:view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_KEYS = [
  'admin',
  'club_manager',
  'front_desk',
  'finance',
  'coach',
  'member',
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

export interface RoleDefinition {
  key: RoleKey;
  name: string;
  description: string;
}

export const ROLE_DEFINITIONS: Record<RoleKey, RoleDefinition> = {
  admin: {
    key: 'admin',
    name: 'Administrador',
    description: 'Acceso completo a la configuración, usuarios y operación del club.',
  },
  club_manager: {
    key: 'club_manager',
    name: 'Gerente del club',
    description: 'Gestiona miembros, clases, reservas, planes y comunicación del club.',
  },
  front_desk: {
    key: 'front_desk',
    name: 'Recepción',
    description: 'Atiende miembros, inscripciones, reservas y pagos en efectivo.',
  },
  finance: {
    key: 'finance',
    name: 'Finanzas',
    description: 'Administra planes, cobros, facturas, pagos, gastos y reportes.',
  },
  coach: {
    key: 'coach',
    name: 'Entrenador',
    description: 'Gestiona sus clases, asistencia y alumnos inscritos en sus sesiones.',
  },
  member: {
    key: 'member',
    name: 'Miembro',
    description: 'Consulta y gestiona su información, reservas, inscripciones y pagos.',
  },
};

const ADMIN_PERMISSIONS: readonly Permission[] = PERMISSIONS;

/**
 * Role matrix derived from DESIGN.md §3. Keep in sync with the capability
 * table there; `tests/unit/permissions.test.ts` asserts each role explicitly.
 */
export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  admin: ADMIN_PERMISSIONS,
  club_manager: [
    'dashboard:view',
    'settings:view',
    'roles:view',
    'users:manage',
    'invitations:invite_staff',
    'invitations:invite_members',
    'members:view',
    'members:view_medical',
    'members:view_billing',
    'members:manage',
    'guardians:manage',
    'plans:view',
    'plans:manage',
    'subscriptions:view',
    'subscriptions:assign',
    'subscriptions:manage',
    'classes:view',
    'classes:manage',
    'classes:manage_own',
    'enrollments:manage',
    'bookings:view',
    'bookings:manage',
    'bookings:book_for_members',
    'bookings:override',
    'bookings:block',
    'charges:view',
    'invoices:view',
    'expenses:view',
    'reports:view',
    'announcements:send',
  ],
  front_desk: [
    'dashboard:view',
    'invitations:invite_members',
    'members:view',
    'members:manage',
    'guardians:manage',
    'plans:view',
    'subscriptions:view',
    'subscriptions:assign',
    'classes:view',
    'enrollments:manage',
    'bookings:view',
    'bookings:book_for_members',
    'invoices:view',
    'payments:record',
  ],
  finance: [
    'dashboard:view',
    'members:view',
    'members:view_billing',
    'plans:view',
    'plans:manage',
    'subscriptions:view',
    'subscriptions:manage',
    'discounts:manage',
    'charges:view',
    'charges:manage',
    'invoices:view',
    'invoices:manage',
    'invoices:pay',
    'payments:record',
    'payments:reconcile',
    'expenses:view',
    'expenses:manage',
    'reports:view',
  ],
  coach: ['dashboard:view', 'members:view', 'classes:view', 'classes:manage_own', 'bookings:view'],
  member: [
    'dashboard:view',
    'members:view',
    'plans:view',
    'subscriptions:view',
    'classes:view',
    'enrollments:self',
    'waitlist:join',
    'bookings:view',
    'bookings:self',
    'invoices:view',
    'invoices:pay',
    'notifications:manage_own',
  ],
};

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** Union of permissions for the given roles, in stable catalog order. */
export function getPermissionsForRoles(roles: readonly RoleKey[]): Permission[] {
  const granted = new Set<Permission>();
  for (const role of roles) {
    const rolePermissions = ROLE_PERMISSIONS[role];
    if (!rolePermissions) continue;
    for (const permission of rolePermissions) granted.add(permission);
  }
  return PERMISSIONS.filter((permission) => granted.has(permission));
}

export function hasPermission(roles: readonly RoleKey[], permission: Permission): boolean {
  return roles.some((role) => ROLE_PERMISSIONS[role]?.includes(permission) ?? false);
}
