import { and, eq, sql } from 'drizzle-orm';
import { organizationSettings, organizations, roles, userRoles } from '@/db/schema';
import { seedDatabase, type SeedOptions, type SeedResult } from '@/db/seed';
import { getDb } from '@/lib/db';
import { getAuth } from '@/modules/auth/auth';

const TRUNCATE_ORDER = [
  'audit_logs',
  'jobs',
  'notification_deliveries',
  'notifications',
  'notification_preferences',
  'announcements',
  'payment_webhook_events',
  'wompi_transactions',
  'expenses',
  'attachments',
  'attendance_records',
  'waitlist_entries',
  'enrollments',
  'bookings',
  'staff_blocks',
  'resource_blocks',
  'program_sessions',
  'programs',
  'facilities',
  'invitations',
  'billing_runs',
  'payment_allocations',
  'payments',
  'invoice_lines',
  'invoices',
  'charges',
  'document_sequences',
  'subscription_discounts',
  'subscriptions',
  'discounts',
  'membership_plans',
  'member_guardians',
  'members',
  'user_roles',
  'roles',
  'sports',
  'organization_settings',
  'organizations',
  'sessions',
  'accounts',
  'verifications',
  'users',
] as const;

/** Wipe every table (dev/test databases only) so each test starts from a known state. */
export async function resetDatabase(): Promise<void> {
  await getDb().execute(
    sql.raw(`TRUNCATE TABLE ${TRUNCATE_ORDER.join(', ')} RESTART IDENTITY CASCADE`),
  );
}

/** Empty the database and run the real seed. */
export async function resetAndSeed(options?: SeedOptions): Promise<SeedResult> {
  await resetDatabase();
  return seedDatabase(options);
}

/** Default admin credentials used by the seed (matches `.env.test` / CI). */
export function seedAdminCredentials() {
  return {
    name: process.env.SEED_ADMIN_NAME ?? 'Test Administrator',
    email: (process.env.SEED_ADMIN_EMAIL ?? 'admin@test.local').trim().toLowerCase(),
    password: process.env.SEED_ADMIN_PASSWORD ?? 'TestPass123!',
  };
}

export interface SignedInSession {
  token: string;
  userId: string;
  /** `name=value` pair ready to send as the `cookie` header. */
  cookie: string;
  setCookie: string;
}

/** Sign in through Better Auth and return both the session token and cookie header. */
export async function signInAs(email: string, password: string): Promise<SignedInSession> {
  const { headers, response } = await getAuth().api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const setCookie = headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  return { token: response.token, userId: response.user.id, cookie, setCookie };
}

/** Create a Better Auth user (hashed password) without any organization role. */
export async function createUser(input: { name: string; email: string; password?: string }) {
  const created = await getAuth().api.signUpEmail({
    body: {
      name: input.name,
      email: input.email,
      password: input.password ?? 'TestPass123!',
    },
  });
  return created.user;
}

/** Assign an existing organization role to a user (idempotent). */
export async function assignRole(userId: string, organizationId: string, roleKey: string) {
  const db = getDb();
  const [role] = await db
    .select()
    .from(roles)
    .where(and(eq(roles.organizationId, organizationId), eq(roles.key, roleKey)))
    .limit(1);
  if (!role) {
    throw new Error(`Role "${roleKey}" not found in organization ${organizationId}`);
  }
  await db
    .insert(userRoles)
    .values({ organizationId, userId, roleId: role.id })
    .onConflictDoNothing();
  return role;
}

/** Insert a second tenant (organization + default settings) for isolation tests. */
export async function createOrganization(slug: string, name: string) {
  const db = getDb();
  const [organization] = await db.insert(organizations).values({ slug, name }).returning();
  if (!organization) throw new Error('Failed to create organization');
  await db.insert(organizationSettings).values({ organizationId: organization.id, name });
  return organization;
}
