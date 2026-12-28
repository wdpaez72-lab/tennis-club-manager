import { and, eq } from 'drizzle-orm';
import { getAuth } from '@/modules/auth/auth';
import { ROLE_DEFINITIONS } from '@/modules/auth/permissions';
import { getDb } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { organizationSettings, organizations, roles, sports, userRoles, users } from '@/db/schema';

export interface SeedOptions {
  organizationSlug?: string;
  organizationName?: string;
  adminName?: string;
  adminEmail?: string;
  adminPassword?: string;
}

export interface SeedResult {
  organizationId: string;
  organizationSlug: string;
  adminUserId: string;
  adminEmail: string;
  adminCreated: boolean;
  settingsCreated: boolean;
  rolesSeeded: number;
  sportsSeeded: number;
}

/**
 * Idempotent seed for Phase 0:
 * - default organization + 1:1 settings (es-CO, COP, America/Bogota, scheduling defaults)
 * - six system roles for the organization
 * - `tennis` sport
 * - admin account from env (created via Better Auth so the password is hashed)
 *   and its `admin` role assignment.
 *
 * Running it repeatedly never duplicates rows and never overwrites an existing
 * admin password.
 */
export async function seedDatabase(options: SeedOptions = {}): Promise<SeedResult> {
  const env = getServerEnv();
  const db = getDb();

  const organizationSlug = (options.organizationSlug ?? env.DEFAULT_ORGANIZATION_SLUG)
    .trim()
    .toLowerCase();
  const organizationName = (options.organizationName ?? env.SEED_ORGANIZATION_NAME).trim();
  const adminName = options.adminName ?? env.SEED_ADMIN_NAME;
  const adminEmail = (options.adminEmail ?? env.SEED_ADMIN_EMAIL).trim().toLowerCase();
  const adminPassword = options.adminPassword ?? env.SEED_ADMIN_PASSWORD;

  // 1. Organization
  await db
    .insert(organizations)
    .values({ name: organizationName, slug: organizationSlug })
    .onConflictDoNothing({ target: organizations.slug });

  const [organization] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, organizationSlug))
    .limit(1);

  if (!organization) {
    throw new Error(`No se pudo crear la organización "${organizationSlug}".`);
  }

  // 2. Settings (1:1). Insert only if missing so club edits are preserved.
  const insertedSettings = await db
    .insert(organizationSettings)
    .values({ organizationId: organization.id, name: organizationName })
    .onConflictDoNothing({ target: organizationSettings.organizationId })
    .returning({ organizationId: organizationSettings.organizationId });
  const settingsCreated = insertedSettings.length > 0;

  // 3. Roles (upsert names/descriptions so catalog changes propagate)
  const now = new Date();
  for (const definition of Object.values(ROLE_DEFINITIONS)) {
    await db
      .insert(roles)
      .values({
        organizationId: organization.id,
        key: definition.key,
        name: definition.name,
        description: definition.description,
        isSystem: true,
      })
      .onConflictDoUpdate({
        target: [roles.organizationId, roles.key],
        set: { name: definition.name, description: definition.description, updatedAt: now },
      });
  }

  const roleRows = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(eq(roles.organizationId, organization.id));

  // 4. Default sport `tennis`
  const insertedSports = await db
    .insert(sports)
    .values({ organizationId: organization.id, key: 'tennis', name: 'Tenis' })
    .onConflictDoNothing({ target: [sports.organizationId, sports.key] })
    .returning({ id: sports.id });

  // 5. Admin account
  const [existingUser] = await db.select().from(users).where(eq(users.email, adminEmail)).limit(1);

  let adminUserId: string;
  let adminCreated = false;

  if (existingUser) {
    adminUserId = existingUser.id;
  } else {
    const auth = getAuth();
    const created = await auth.api.signUpEmail({
      body: { name: adminName, email: adminEmail, password: adminPassword },
    });
    adminUserId = created.user.id;
    adminCreated = true;
  }

  // 6. Assign the admin role in this organization (idempotent)
  const adminRole = roleRows.find((role) => role.key === 'admin');
  if (!adminRole) {
    throw new Error('No se encontró el rol "admin" tras la siembra.');
  }

  await db
    .insert(userRoles)
    .values({
      organizationId: organization.id,
      userId: adminUserId,
      roleId: adminRole.id,
    })
    .onConflictDoNothing({
      target: [userRoles.organizationId, userRoles.userId, userRoles.roleId],
    });

  // Ensure the admin's locale matches the club default the first time.
  if (existingUser && (existingUser.locale === null || existingUser.locale === '')) {
    await db
      .update(users)
      .set({ locale: 'es-CO', updatedAt: now })
      .where(and(eq(users.id, adminUserId), eq(users.email, adminEmail)));
  }

  return {
    organizationId: organization.id,
    organizationSlug,
    adminUserId,
    adminEmail,
    adminCreated,
    settingsCreated,
    rolesSeeded: roleRows.length,
    sportsSeeded: insertedSports.length,
  };
}
