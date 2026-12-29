import { and, eq } from 'drizzle-orm';
import { organizations, roles, userRoles } from '@/db/schema';
import { getDb } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { emitPasswordReset } from './events';

/**
 * Queue the password reset email through the notification outbox. Called by
 * Better Auth's `sendResetPassword` callback: resolves the user's organization
 * (first organization role membership, falling back to the seeded default
 * organization) and writes the email delivery inside a transaction.
 */
export async function sendPasswordResetForUser(input: {
  userId: string;
  name: string;
  email: string;
  locale?: string | null;
  resetUrl: string;
  expiresInMinutes?: number;
}): Promise<void> {
  const db = getDb();
  const [membership] = await db
    .select({ organizationId: userRoles.organizationId })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .where(eq(userRoles.userId, input.userId))
    .limit(1);
  let organizationId = membership?.organizationId;
  if (!organizationId) {
    const env = getServerEnv();
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, env.DEFAULT_ORGANIZATION_SLUG))
      .limit(1);
    organizationId = org?.id;
  }
  if (!organizationId) return;
  await db.transaction(async (tx) => {
    await emitPasswordReset(tx, {
      organizationId,
      userId: input.userId,
      name: input.name,
      email: input.email,
      locale: input.locale ?? null,
      resetUrl: input.resetUrl,
      expiresInMinutes: input.expiresInMinutes ?? 60,
    });
  });
}
