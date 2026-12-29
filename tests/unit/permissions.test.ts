import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  ROLE_PERMISSIONS,
  getPermissionsForRoles,
  hasPermission,
  isPermission,
  isRoleKey,
  type Permission,
  type RoleKey,
} from '@/modules/auth/permissions';

/**
 * Explicit expected matrix per role (DESIGN.md §3). If the product matrix
 * changes, update ROLE_PERMISSIONS and this table together so the change is
 * always intentional and reviewed.
 */
const EXPECTED: Record<RoleKey, Permission[]> = {
  admin: [...PERMISSIONS],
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

describe('permission catalog', () => {
  it('has unique, non-empty permission keys', () => {
    expect(PERMISSIONS.length).toBeGreaterThan(0);
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const permission of PERMISSIONS) {
      expect(permission).toMatch(/^[a-z_]+:[a-z_]+$/);
    }
  });

  it('grants every catalog permission to at least one role', () => {
    const granted = new Set<Permission>();
    for (const key of ROLE_KEYS) {
      for (const permission of ROLE_PERMISSIONS[key]) granted.add(permission);
    }
    const ungranted = PERMISSIONS.filter((permission) => !granted.has(permission));
    expect(ungranted).toEqual([]);
  });

  it('defines metadata for all six roles with keys matching the catalog', () => {
    expect([...ROLE_KEYS].sort()).toEqual(
      ['admin', 'club_manager', 'coach', 'finance', 'front_desk', 'member'].sort(),
    );
    for (const key of ROLE_KEYS) {
      expect(ROLE_DEFINITIONS[key].key).toBe(key);
      expect(ROLE_DEFINITIONS[key].name.length).toBeGreaterThan(0);
      expect(ROLE_DEFINITIONS[key].description.length).toBeGreaterThan(0);
    }
  });

  it('only assigns known permissions to roles', () => {
    for (const key of ROLE_KEYS) {
      for (const permission of ROLE_PERMISSIONS[key]) {
        expect(isPermission(permission)).toBe(true);
      }
      expect(new Set(ROLE_PERMISSIONS[key]).size).toBe(ROLE_PERMISSIONS[key].length);
    }
  });
});

describe.each(ROLE_KEYS)('role matrix: %s', (role) => {
  it('matches the documented permission set exactly', () => {
    const actual = [...ROLE_PERMISSIONS[role]].sort();
    const expected = [...EXPECTED[role]].sort();
    expect(actual).toEqual(expected);
  });

  it('lists permissions in stable catalog order', () => {
    const indexes = ROLE_PERMISSIONS[role].map((permission) => PERMISSIONS.indexOf(permission));
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });
});

describe('role boundaries', () => {
  it('admin is the only role that can manage settings or assign roles', () => {
    for (const role of ROLE_KEYS) {
      if (role === 'admin') continue;
      expect(hasPermission([role], 'settings:manage')).toBe(false);
      expect(hasPermission([role], 'roles:assign')).toBe(false);
      expect(hasPermission([role], 'audit:view')).toBe(false);
    }
    expect(hasPermission(['admin'], 'settings:manage')).toBe(true);
    expect(hasPermission(['admin'], 'roles:assign')).toBe(true);
    expect(hasPermission(['admin'], 'audit:view')).toBe(true);
  });

  it('gives club_manager member, class, booking and announcement management without finances write access', () => {
    expect(hasPermission(['club_manager'], 'members:manage')).toBe(true);
    expect(hasPermission(['club_manager'], 'classes:manage')).toBe(true);
    expect(hasPermission(['club_manager'], 'bookings:override')).toBe(true);
    expect(hasPermission(['club_manager'], 'announcements:send')).toBe(true);
    expect(hasPermission(['club_manager'], 'payments:record')).toBe(false);
    expect(hasPermission(['club_manager'], 'invoices:manage')).toBe(false);
    expect(hasPermission(['club_manager'], 'expenses:manage')).toBe(false);
    expect(hasPermission(['club_manager'], 'discounts:manage')).toBe(false);
  });

  it('front desk can enroll, book for members and record payments but not void or reconcile them', () => {
    expect(hasPermission(['front_desk'], 'enrollments:manage')).toBe(true);
    expect(hasPermission(['front_desk'], 'bookings:book_for_members')).toBe(true);
    expect(hasPermission(['front_desk'], 'payments:record')).toBe(true);
    expect(hasPermission(['front_desk'], 'payments:reconcile')).toBe(false);
    // Front desk can open invoices to record a partial cash payment, but cannot manage them.
    expect(hasPermission(['front_desk'], 'invoices:view')).toBe(true);
    expect(hasPermission(['front_desk'], 'invoices:manage')).toBe(false);
    expect(hasPermission(['front_desk'], 'expenses:view')).toBe(false);
    expect(hasPermission(['front_desk'], 'members:view_medical')).toBe(false);
  });

  it('finance owns billing operations without member or class management', () => {
    expect(hasPermission(['finance'], 'invoices:manage')).toBe(true);
    expect(hasPermission(['finance'], 'payments:reconcile')).toBe(true);
    expect(hasPermission(['finance'], 'expenses:manage')).toBe(true);
    expect(hasPermission(['finance'], 'discounts:manage')).toBe(true);
    expect(hasPermission(['finance'], 'reports:view')).toBe(true);
    expect(hasPermission(['finance'], 'members:manage')).toBe(false);
    expect(hasPermission(['finance'], 'classes:manage')).toBe(false);
    expect(hasPermission(['finance'], 'bookings:manage')).toBe(false);
  });

  it('coach only manages own classes and views members and bookings', () => {
    expect(hasPermission(['coach'], 'classes:manage_own')).toBe(true);
    expect(hasPermission(['coach'], 'classes:manage')).toBe(false);
    expect(hasPermission(['coach'], 'enrollments:manage')).toBe(false);
    expect(hasPermission(['coach'], 'bookings:manage')).toBe(false);
    expect(hasPermission(['coach'], 'members:manage')).toBe(false);
  });

  it('member is restricted to self-service capabilities', () => {
    expect(hasPermission(['member'], 'enrollments:self')).toBe(true);
    expect(hasPermission(['member'], 'bookings:self')).toBe(true);
    expect(hasPermission(['member'], 'invoices:pay')).toBe(true);
    expect(hasPermission(['member'], 'waitlist:join')).toBe(true);
    expect(hasPermission(['member'], 'notifications:manage_own')).toBe(true);
    expect(hasPermission(['member'], 'bookings:book_for_members')).toBe(false);
    expect(hasPermission(['member'], 'enrollments:manage')).toBe(false);
    expect(hasPermission(['member'], 'invoices:view')).toBe(true);
    expect(hasPermission(['member'], 'payments:record')).toBe(false);
    expect(hasPermission(['member'], 'settings:view')).toBe(false);
  });
});

describe('effective permissions', () => {
  it('unions permissions across multiple roles in stable catalog order without duplicates', () => {
    const combined = getPermissionsForRoles(['member', 'coach', 'front_desk']);
    const expected = new Set<Permission>([
      ...ROLE_PERMISSIONS.member,
      ...ROLE_PERMISSIONS.coach,
      ...ROLE_PERMISSIONS.front_desk,
    ]);
    expect(combined).toEqual(PERMISSIONS.filter((permission) => expected.has(permission)));
    expect(new Set(combined).size).toBe(combined.length);
    expect(combined).toContain('bookings:self');
    expect(combined).toContain('classes:manage_own');
    expect(combined).toContain('payments:record');
    expect(combined).not.toContain('settings:manage');
  });

  it('gives admin every permission even when combined with other roles', () => {
    expect(getPermissionsForRoles(['admin', 'member'])).toEqual([...PERMISSIONS]);
  });

  it('returns an empty list when no roles are assigned', () => {
    expect(getPermissionsForRoles([])).toEqual([]);
    expect(hasPermission([], 'dashboard:view')).toBe(false);
  });

  it('ignores unknown role keys defensively', () => {
    const bogus = 'superuser' as RoleKey;
    expect(getPermissionsForRoles([bogus, 'coach'])).toEqual([...ROLE_PERMISSIONS.coach]);
    expect(hasPermission([bogus], 'settings:manage')).toBe(false);
  });

  it('type guards accept catalog values and reject unknown ones', () => {
    expect(isRoleKey('finance')).toBe(true);
    expect(isRoleKey('treasurer')).toBe(false);
    expect(isPermission('payments:record')).toBe(true);
    expect(isPermission('payments:delete')).toBe(false);
  });
});
