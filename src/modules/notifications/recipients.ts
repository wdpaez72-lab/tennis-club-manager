import { and, eq, inArray } from 'drizzle-orm';
import {
  enrollments,
  memberGuardians,
  members,
  programs,
  roles,
  userRoles,
  users,
} from '@/db/schema';
import type { DbExecutor } from '@/lib/db';
import type { AnnouncementAudience } from '@/db/schema/notifications';
import { isRoleKey } from '@/modules/auth/permissions';

/** A resolved notification recipient (linked user account + contact points). */
export interface NotificationRecipient {
  userId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  locale: string | null;
}

function recipientKey(recipient: NotificationRecipient): string {
  if (recipient.userId) return `user:${recipient.userId}`;
  if (recipient.email) return `email:${recipient.email.toLowerCase()}`;
  return `phone:${recipient.phone ?? 'unknown'}`;
}

function mergeRecipient(
  target: Map<string, NotificationRecipient>,
  recipient: NotificationRecipient,
): void {
  const key = recipientKey(recipient);
  const existing = target.get(key);
  if (!existing) {
    target.set(key, { ...recipient });
    return;
  }
  if (!existing.phone && recipient.phone) existing.phone = recipient.phone;
  if (!existing.email && recipient.email) existing.email = recipient.email;
  if (!existing.locale && recipient.locale) existing.locale = recipient.locale;
}

/**
 * Recipients for a member event: the member's linked user account when it
 * exists; otherwise (juniors / unlinked accounts) the linked guardian users.
 * The phone number comes from the member profile only for the member's own
 * account — guardian numbers are not stored, so SMS/WhatsApp stay skipped for
 * guardians unless they have their own linked member record.
 */
export async function resolveMemberRecipients(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<NotificationRecipient[]> {
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  if (!member) return [];
  const displayName = `${member.firstName} ${member.lastName}`.trim();

  if (member.userId) {
    const [user] = await executor
      .select({ id: users.id, email: users.email, locale: users.locale })
      .from(users)
      .where(eq(users.id, member.userId))
      .limit(1);
    if (user) {
      return [
        {
          userId: user.id,
          name: displayName,
          email: user.email ?? member.email ?? null,
          phone: member.phone ?? null,
          locale: user.locale ?? null,
        },
      ];
    }
  }

  const guardianRows = await executor
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      locale: users.locale,
    })
    .from(memberGuardians)
    .innerJoin(users, eq(users.id, memberGuardians.guardianUserId))
    .where(
      and(
        eq(memberGuardians.organizationId, organizationId),
        eq(memberGuardians.memberId, memberId),
      ),
    );
  if (guardianRows.length > 0) {
    return guardianRows.map((row) => ({
      userId: row.userId,
      name: row.name,
      email: row.email,
      phone: null,
      locale: row.locale ?? null,
    }));
  }

  // Unlinked adult member: no inbox yet, but transactional emails can still
  // reach the contact address on the member profile.
  if (member.email || member.phone) {
    return [
      {
        userId: null,
        name: displayName,
        email: member.email ?? null,
        phone: member.phone ?? null,
        locale: null,
      },
    ];
  }
  return [];
}

/** Resolve recipients for several members, deduplicated by user/email. */
export async function resolveMembersRecipients(
  executor: DbExecutor,
  organizationId: string,
  memberIds: readonly string[],
): Promise<NotificationRecipient[]> {
  const result = new Map<string, NotificationRecipient>();
  const seen = new Set<string>();
  for (const memberId of memberIds) {
    if (seen.has(memberId)) continue;
    seen.add(memberId);
    for (const recipient of await resolveMemberRecipients(executor, organizationId, memberId)) {
      mergeRecipient(result, recipient);
    }
  }
  return [...result.values()];
}

/**
 * Resolve an announcement audience selector to unique user recipients.
 * Selectors are OR-ed (any matching selector includes the user):
 * - `all`: every user holding at least one role in the organization;
 * - `roles`: users holding any of the given role keys;
 * - `programIds`: active enrollments in those programs (member + guardians);
 * - `memberIds`: specific members (member + guardians).
 */
export async function resolveAnnouncementAudience(
  executor: DbExecutor,
  organizationId: string,
  audience: AnnouncementAudience,
): Promise<NotificationRecipient[]> {
  const result = new Map<string, NotificationRecipient>();
  const wantsAll = audience.all === true;
  const roleKeys = (audience.roles ?? []).filter(
    (key) => typeof key === 'string' && isRoleKey(key),
  );

  if (wantsAll || roleKeys.length > 0) {
    const conditions = [eq(userRoles.organizationId, organizationId)];
    if (!wantsAll) conditions.push(inArray(roles.key, roleKeys));
    const rows = await executor
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        locale: users.locale,
      })
      .from(userRoles)
      .innerJoin(
        roles,
        and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, organizationId)),
      )
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(...conditions));
    const userIds = [...new Set(rows.map((row) => row.userId))];
    const linkedMembers = userIds.length
      ? await executor
          .select({ userId: members.userId, phone: members.phone })
          .from(members)
          .where(and(eq(members.organizationId, organizationId), inArray(members.userId, userIds)))
      : [];
    const phoneByUser = new Map(linkedMembers.map((row) => [row.userId, row.phone]));
    for (const row of rows) {
      mergeRecipient(result, {
        userId: row.userId,
        name: row.name,
        email: row.email,
        phone: phoneByUser.get(row.userId) ?? null,
        locale: row.locale ?? null,
      });
    }
  }

  const programIds = [...new Set(audience.programIds ?? [])];
  if (programIds.length > 0) {
    const rows = await executor
      .select({ memberId: enrollments.memberId })
      .from(enrollments)
      .innerJoin(
        programs,
        and(eq(programs.id, enrollments.programId), eq(programs.organizationId, organizationId)),
      )
      .where(
        and(
          eq(enrollments.organizationId, organizationId),
          eq(enrollments.status, 'active'),
          inArray(enrollments.programId, programIds),
        ),
      );
    for (const recipient of await resolveMembersRecipients(
      executor,
      organizationId,
      rows.map((row) => row.memberId),
    )) {
      mergeRecipient(result, recipient);
    }
  }

  const memberIds = [...new Set(audience.memberIds ?? [])];
  if (memberIds.length > 0) {
    for (const recipient of await resolveMembersRecipients(executor, organizationId, memberIds)) {
      mergeRecipient(result, recipient);
    }
  }

  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
