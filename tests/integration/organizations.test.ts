import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import {
  auditLogs,
  jobs,
  organizationSettings,
  organizations,
  roles,
  sports,
  userRoles,
  users,
} from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { closeDb, getDb, withTransaction } from '@/lib/db';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { getPermissionsForRoles, ROLE_PERMISSIONS } from '@/modules/auth/permissions';
import { logAudit } from '@/modules/audit/service';
import {
  buildOrgContext,
  getDefaultOrganization,
  getOrganizationBySlug,
  getUserRolesInOrganization,
  requirePermission,
} from '@/modules/organizations/context';
import {
  updateOrganizationSettings,
  updateOrganizationSettingsSchema,
} from '@/modules/organizations/settings';
import { enqueueJob } from '@/modules/jobs/service';
import { assignRole, createOrganization, createUser, resetAndSeed } from './helpers';

const db = () => getDb();

let adminUserId: string;

function sessionLike(
  user: { id: string; name: string; email: string },
  sessionId = 'session-test',
) {
  return { user, session: { id: sessionId } };
}

beforeAll(async () => {
  const seeded = await resetAndSeed();
  adminUserId = seeded.adminUserId;
});

afterAll(async () => {
  await closeDb();
});

describe('seed idempotency', () => {
  it('creates the organization, settings, roles, sport and admin on first run', async () => {
    const [org] = await db().select().from(organizations);
    expect(org).toMatchObject({ slug: 'default-club', name: 'Club de Tenis' });

    const [settings] = await db().select().from(organizationSettings);
    expect(settings).toMatchObject({
      organizationId: org!.id,
      name: 'Club de Tenis',
      locale: 'es-CO',
      currency: 'COP',
      timezone: 'America/Bogota',
      enabledSports: ['tennis'],
      bookingHorizonDays: 14,
      cancellationWindowHours: 24,
      waitlistOfferExpiryHours: 24,
      gracePeriodDays: 5,
      notificationChannels: { inApp: true, email: true, whatsapp: false, sms: false, push: false },
    });

    const roleRows = await db().select().from(roles);
    expect(roleRows.map((role) => role.key).sort()).toEqual(
      ['admin', 'club_manager', 'coach', 'finance', 'front_desk', 'member'].sort(),
    );
    expect(roleRows.every((role) => role.organizationId === org!.id && role.isSystem)).toBe(true);

    expect(await db().select().from(sports)).toHaveLength(1);
    expect(await db().select().from(users)).toHaveLength(1);
    expect(await db().select().from(userRoles)).toHaveLength(1);
  });

  it('is idempotent: re-running never duplicates rows or overwrites the admin', async () => {
    const before = await db().select().from(organizationSettings);
    const [adminBefore] = await db().select().from(users).where(eq(users.id, adminUserId));

    const result = await seedDatabase();
    expect(result).toMatchObject({
      adminCreated: false,
      settingsCreated: false,
      rolesSeeded: 6,
      sportsSeeded: 0,
      adminUserId,
    });

    expect(await db().select().from(organizations)).toHaveLength(1);
    expect(await db().select().from(organizationSettings)).toHaveLength(1);
    expect(await db().select().from(roles)).toHaveLength(6);
    expect(await db().select().from(sports)).toHaveLength(1);
    expect(await db().select().from(users)).toHaveLength(1);
    expect(await db().select().from(userRoles)).toHaveLength(1);

    const [adminAfter] = await db().select().from(users).where(eq(users.id, adminUserId));
    expect(adminAfter).toEqual(adminBefore);
    expect(await db().select().from(organizationSettings)).toEqual(before);
  });

  it('recreates the admin only if the user row is missing', async () => {
    // Remove the admin's role assignment + account, then re-run the seed.
    await db().delete(userRoles).where(eq(userRoles.userId, adminUserId));
    await db().delete(users).where(eq(users.id, adminUserId));

    const reseeded = await seedDatabase();
    expect(reseeded.adminCreated).toBe(true);
    expect(reseeded.organizationId).toBeTruthy();
    expect(await db().select().from(users)).toHaveLength(1);
    expect(await db().select().from(userRoles)).toHaveLength(1);
    adminUserId = reseeded.adminUserId;
  });
});

describe('organization lookups', () => {
  it('returns the default organization with its settings', async () => {
    const { organization, settings } = await getDefaultOrganization();
    expect(organization.slug).toBe('default-club');
    expect(settings.organizationId).toBe(organization.id);
    expect(settings.timezone).toBe('America/Bogota');
  });

  it('throws NotFoundError for an unknown organization slug', async () => {
    await expect(getOrganizationBySlug('no-existe')).rejects.toBeInstanceOf(NotFoundError);
    await expect(getOrganizationBySlug('no-existe')).rejects.toThrow(/no-existe/);
  });
});

describe('organization-scoped roles', () => {
  it('returns only roles assigned inside the requested organization', async () => {
    const defaultOrg = (await getDefaultOrganization()).organization;
    const otherOrg = await createOrganization('otro-club', 'Otro Club');

    const [coachRoleInOtherOrg] = await db()
      .insert(roles)
      .values({ organizationId: otherOrg.id, key: 'coach', name: 'Entrenador' })
      .returning();

    const user = await createUser({ name: 'Persona Mixta', email: 'mixta@club.test' });

    // Misconfigured cross-tenant row: assignment says org A, role row belongs to org B.
    await db().insert(userRoles).values({
      organizationId: defaultOrg.id,
      userId: user.id,
      roleId: coachRoleInOtherOrg!.id,
    });

    // Neither organization may treat that as a valid role because the join
    // requires both sides to share the same organization_id.
    expect(await getUserRolesInOrganization(user.id, defaultOrg.id)).toEqual([]);
    expect(await getUserRolesInOrganization(user.id, otherOrg.id)).toEqual([]);

    // buildOrgContext resolves only the default organization; no role => 403.
    await expect(
      buildOrgContext(sessionLike({ id: user.id, name: user.name, email: user.email })),
    ).rejects.toMatchObject({ status: 403, code: 'NO_ORGANIZATION_ACCESS' });

    // A legitimate assignment in the other organization works there, not here.
    await db()
      .insert(userRoles)
      .values({ organizationId: otherOrg.id, userId: user.id, roleId: coachRoleInOtherOrg!.id });
    expect(await getUserRolesInOrganization(user.id, otherOrg.id)).toEqual(['coach']);
    expect(await getUserRolesInOrganization(user.id, defaultOrg.id)).toEqual([]);

    // And a valid assignment in the default organization only affects it.
    await assignRole(user.id, defaultOrg.id, 'front_desk');
    expect(await getUserRolesInOrganization(user.id, defaultOrg.id)).toEqual(['front_desk']);
    expect(await getUserRolesInOrganization(user.id, otherOrg.id)).toEqual(['coach']);

    // cleanup for later tests
    await db().delete(organizations).where(eq(organizations.id, otherOrg.id));
    await db().delete(users).where(eq(users.id, user.id));
  });

  it('unions permissions across multiple roles in one organization', async () => {
    const defaultOrg = (await getDefaultOrganization()).organization;
    const user = await createUser({ name: 'Multi Rol', email: 'multi@club.test' });
    await assignRole(user.id, defaultOrg.id, 'finance');
    await assignRole(user.id, defaultOrg.id, 'coach');
    await assignRole(user.id, defaultOrg.id, 'front_desk');

    const roleKeys = await getUserRolesInOrganization(user.id, defaultOrg.id);
    expect(roleKeys).toEqual(['coach', 'finance', 'front_desk']);

    const ctx = await buildOrgContext(
      sessionLike({ id: user.id, name: user.name, email: user.email }, 'session-multi'),
    );
    expect(ctx.organizationId).toBe(defaultOrg.id);
    expect(ctx.roles).toEqual(['coach', 'finance', 'front_desk']);
    expect(ctx.permissions).toEqual(getPermissionsForRoles(['coach', 'finance', 'front_desk']));
    expect(ctx.permissions).toContain('classes:manage_own'); // coach
    expect(ctx.permissions).toContain('payments:reconcile'); // finance
    expect(ctx.permissions).toContain('payments:record'); // front desk + finance
    expect(ctx.permissions).not.toContain('settings:manage');
    expect(ctx.permissions).not.toContain('roles:assign');
    expect(ctx.user).toEqual({
      id: user.id,
      name: 'Multi Rol',
      email: 'multi@club.test',
      locale: 'es-CO',
    });
    expect(ctx.sessionId).toBe('session-multi');

    // requirePermission allows granted keys and rejects the rest with a typed error.
    expect(() => requirePermission(ctx, 'invoices:manage')).not.toThrow();
    try {
      requirePermission(ctx, 'settings:manage');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error).toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
        details: { permission: 'settings:manage' },
      });
    }

    await db().delete(users).where(eq(users.id, user.id));
  });

  it('gives the seeded admin every catalog permission', async () => {
    const [admin] = await db().select().from(users).where(eq(users.id, adminUserId));
    const ctx = await buildOrgContext(sessionLike(admin!));
    expect(ctx.roles).toEqual(['admin']);
    expect(ctx.permissions).toEqual([...ROLE_PERMISSIONS.admin]);
    for (const permission of ctx.permissions) {
      expect(() => requirePermission(ctx, permission)).not.toThrow();
    }
  });
});

describe('updateOrganizationSettings', () => {
  it('validates and normalizes input', () => {
    const parsed = updateOrganizationSettingsSchema.parse({
      name: '  Club Nuevo  ',
      contactEmail: '  INFO@Club.CO ',
      contactPhone: '',
      bookingHorizonDays: '30',
      cancellationWindowHours: '12',
      waitlistOfferExpiryHours: '6',
      gracePeriodDays: '3',
    });
    expect(parsed).toEqual({
      name: 'Club Nuevo',
      contactEmail: 'info@club.co',
      contactPhone: null,
      bookingHorizonDays: 30,
      cancellationWindowHours: 12,
      waitlistOfferExpiryHours: 6,
      gracePeriodDays: 3,
      reminderLeadHours: 24,
    });

    const invalid = updateOrganizationSettingsSchema.safeParse({
      name: 'A',
      contactEmail: 'no-es-correo',
      contactPhone: '',
      bookingHorizonDays: 0,
      cancellationWindowHours: 12,
      waitlistOfferExpiryHours: 6,
      gracePeriodDays: 3,
      reminderLeadHours: 24,
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      const fields = invalid.error.issues.map((issue) => issue.path.join('.'));
      expect(fields).toEqual(
        expect.arrayContaining(['name', 'contactEmail', 'bookingHorizonDays']),
      );
    }
  });

  it('updates settings, keeps the organization name in sync and writes an audit entry', async () => {
    const [admin] = await db().select().from(users).where(eq(users.id, adminUserId));
    const ctx = await buildOrgContext(sessionLike(admin!));

    const updated = await updateOrganizationSettings(ctx, {
      name: 'Club de Tenis Norte',
      contactEmail: 'contacto@clubnorte.co',
      contactPhone: '+57 601 555 0101',
      bookingHorizonDays: 21,
      cancellationWindowHours: 12,
      waitlistOfferExpiryHours: 6,
      gracePeriodDays: 3,
      reminderLeadHours: 24,
    });

    expect(updated).toMatchObject({
      organizationId: ctx.organizationId,
      name: 'Club de Tenis Norte',
      contactEmail: 'contacto@clubnorte.co',
      contactPhone: '+57 601 555 0101',
      bookingHorizonDays: 21,
      cancellationWindowHours: 12,
      waitlistOfferExpiryHours: 6,
      gracePeriodDays: 3,
      reminderLeadHours: 24,
    });

    const [org] = await db()
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.organizationId));
    expect(org!.name).toBe('Club de Tenis Norte');

    const audits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, ctx.organizationId),
          eq(auditLogs.action, 'settings.update'),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: adminUserId,
      entityType: 'organization_settings',
      entityId: ctx.organizationId,
    });
    expect(audits[0]!.diff).toMatchObject({
      before: {
        name: 'Club de Tenis',
        contactEmail: null,
        contactPhone: null,
        bookingHorizonDays: 14,
        cancellationWindowHours: 24,
      },
      after: {
        name: 'Club de Tenis Norte',
        contactEmail: 'contacto@clubnorte.co',
        contactPhone: '+57 601 555 0101',
        bookingHorizonDays: 21,
        cancellationWindowHours: 12,
      },
    });
  });

  it('forbids roles without settings:manage and leaves data untouched', async () => {
    const defaultOrg = (await getDefaultOrganization()).organization;
    const manager = await createUser({ name: 'Gerente', email: 'gerente@club.test' });
    await assignRole(manager.id, defaultOrg.id, 'club_manager');
    const ctx = await buildOrgContext(sessionLike(manager));
    expect(ctx.permissions).toContain('settings:view');
    expect(ctx.permissions).not.toContain('settings:manage');

    const settingsBefore = await db().select().from(organizationSettings);
    const auditCountBefore = (await db().select().from(auditLogs)).length;

    await expect(
      updateOrganizationSettings(ctx, {
        name: 'Intento No Autorizado',
        contactEmail: null,
        contactPhone: null,
        bookingHorizonDays: 7,
        cancellationWindowHours: 24,
        waitlistOfferExpiryHours: 24,
        gracePeriodDays: 5,
        reminderLeadHours: 24,
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    expect(await db().select().from(organizationSettings)).toEqual(settingsBefore);
    expect(await db().select().from(auditLogs)).toHaveLength(auditCountBefore);

    await db().delete(users).where(eq(users.id, manager.id));
  });

  it('rejects invalid payloads with a ZodError before writing anything', async () => {
    const [admin] = await db().select().from(users).where(eq(users.id, adminUserId));
    const ctx = await buildOrgContext(sessionLike(admin!));
    const settingsBefore = await db().select().from(organizationSettings);
    const auditCountBefore = (await db().select().from(auditLogs)).length;

    await expect(
      updateOrganizationSettings(ctx, {
        name: 'X',
        contactEmail: 'no-es-correo',
        contactPhone: null,
        bookingHorizonDays: 0,
        cancellationWindowHours: 24,
        waitlistOfferExpiryHours: 24,
        gracePeriodDays: 5,
        reminderLeadHours: 24,
      }),
    ).rejects.toBeInstanceOf(ZodError);

    expect(await db().select().from(organizationSettings)).toEqual(settingsBefore);
    expect(await db().select().from(auditLogs)).toHaveLength(auditCountBefore);
  });

  it('scopes updates and audit entries to ctx.organizationId (tenant isolation)', async () => {
    const defaultOrg = (await getDefaultOrganization()).organization;
    const otherOrg = await createOrganization('club-b', 'Club B');

    // Context pretending to operate on Club B with admin capabilities.
    const clubBCtx = {
      organizationId: otherOrg.id,
      user: { id: adminUserId, name: 'Admin', email: 'admin@test.local', locale: 'es-CO' },
      roles: ['admin' as const],
      permissions: [...ROLE_PERMISSIONS.admin],
    };

    await updateOrganizationSettings(clubBCtx, {
      name: 'Club B Renombrado',
      contactEmail: null,
      contactPhone: null,
      bookingHorizonDays: 10,
      cancellationWindowHours: 24,
      waitlistOfferExpiryHours: 24,
      gracePeriodDays: 5,
      reminderLeadHours: 24,
    });

    const [defaultSettings] = await db()
      .select()
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, defaultOrg.id));
    const [clubBSettings] = await db()
      .select()
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, otherOrg.id));
    expect(defaultSettings!.name).toBe('Club de Tenis Norte');
    expect(defaultSettings!.bookingHorizonDays).toBe(21);
    expect(clubBSettings!.name).toBe('Club B Renombrado');
    expect(clubBSettings!.bookingHorizonDays).toBe(10);

    const clubBAudits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.organizationId, otherOrg.id), eq(auditLogs.action, 'settings.update')),
      );
    expect(clubBAudits).toHaveLength(1);
    expect(clubBAudits[0]!.entityId).toBe(otherOrg.id);

    await db().delete(organizations).where(eq(organizations.id, otherOrg.id));
  });
});

describe('audit log and transactions', () => {
  it('writes audit entries and preserves history when the actor is deleted', async () => {
    const [admin] = await db().select().from(users).where(eq(users.id, adminUserId));
    const ctx = await buildOrgContext(sessionLike(admin!));
    const temp = await createUser({ name: 'Temporal', email: 'temporal@club.test' });

    const entry = await logAudit(
      { organizationId: ctx.organizationId, user: { id: temp.id } },
      'member.create',
      { type: 'member', id: 'member-1' },
      { after: { name: 'Sofía' } },
    );
    expect(entry).toMatchObject({
      organizationId: ctx.organizationId,
      actorUserId: temp.id,
      action: 'member.create',
      entityType: 'member',
      entityId: 'member-1',
      diff: { after: { name: 'Sofía' } },
    });

    await db().delete(users).where(eq(users.id, temp.id));
    const [reloaded] = await db().select().from(auditLogs).where(eq(auditLogs.id, entry.id));
    expect(reloaded!.actorUserId).toBeNull();
    expect(reloaded!.action).toBe('member.create');
  });

  it('rolls back audit entries and enqueued jobs when the transaction fails', async () => {
    const defaultOrg = (await getDefaultOrganization()).organization;

    await expect(
      withTransaction(async (tx) => {
        await logAudit(
          { organizationId: defaultOrg.id, user: { id: adminUserId } },
          'transaction.rollback_test',
          { type: 'test' },
          null,
          tx,
        );
        await enqueueJob(tx, {
          organizationId: defaultOrg.id,
          type: 'system.ping',
          dedupeKey: 'rollback-test',
        });
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    const auditRows = await db()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'transaction.rollback_test'));
    expect(auditRows).toHaveLength(0);

    const jobRows = await db().select().from(jobs).where(eq(jobs.dedupeKey, 'rollback-test'));
    expect(jobRows).toHaveLength(0);
  });
});
