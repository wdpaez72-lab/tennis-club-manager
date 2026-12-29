import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './organizations';
import { attachments } from './storage';

export const memberStatusEnum = pgEnum('member_status', ['active', 'inactive']);
export const invitationKindEnum = pgEnum('invitation_kind', ['member', 'guardian', 'staff']);

/**
 * Club member profile. Tenant-owned. `birthDate` determines whether a member
 * is a junior (< 18) or an adult at a given date. Adult members may be linked
 * to a global user account (`userId`, unique per organization); juniors have
 * no direct login in v1 and are reached through `member_guardians`.
 */
export const members = pgTable(
  'members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    birthDate: date('birth_date', { mode: 'string' }).notNull(),
    documentType: text('document_type'),
    documentNumber: text('document_number'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    emergencyContactName: text('emergency_contact_name'),
    emergencyContactPhone: text('emergency_contact_phone'),
    /** Restricted: only roles with `members:view_medical` may read it. */
    medicalNotes: text('medical_notes'),
    photoAttachmentId: uuid('photo_attachment_id').references(() => attachments.id, {
      onDelete: 'set null',
    }),
    status: memberStatusEnum('status').notNull().default('active'),
    joinedAt: date('joined_at', { mode: 'string' }).notNull(),
    /** Internal staff notes (never shown in the member portal). */
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // PostgreSQL treats NULLs as distinct in unique indexes, so many members
    // without an account / document are allowed while real values stay unique.
    uniqueIndex('members_org_user_unique').on(table.organizationId, table.userId),
    uniqueIndex('members_org_document_unique').on(table.organizationId, table.documentNumber),
    index('members_org_status_idx').on(table.organizationId, table.status),
    index('members_org_name_idx').on(table.organizationId, table.lastName, table.firstName),
  ],
);

/**
 * Links a guardian (a global user, possibly still pending invitation by email)
 * to a junior member. Either `guardianUserId` (linked account) or
 * `guardianEmail` (pending invitation) must be present.
 */
export const memberGuardians = pgTable(
  'member_guardians',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    guardianUserId: text('guardian_user_id').references(() => users.id, { onDelete: 'cascade' }),
    guardianEmail: text('guardian_email'),
    relationship: text('relationship').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'member_guardians_contact_check',
      sql`${table.guardianUserId} is not null or ${table.guardianEmail} is not null`,
    ),
    uniqueIndex('member_guardians_member_user_unique').on(table.memberId, table.guardianUserId),
    uniqueIndex('member_guardians_member_email_unique').on(table.memberId, table.guardianEmail),
    index('member_guardians_org_user_idx').on(table.organizationId, table.guardianUserId),
    index('member_guardians_org_email_idx').on(table.organizationId, table.guardianEmail),
  ],
);

/**
 * Staff/member invitation. The raw token is only returned once (at creation
 * or resend); only its SHA-256 hash is stored. Accepting an invitation creates
 * the Better Auth user with the chosen password and links it to the member
 * profile (adult), to the junior(s) as guardian, or to the staff role.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    kind: invitationKindEnum('kind').notNull(),
    intendedRole: text('intended_role').notNull(),
    memberId: uuid('member_id').references(() => members.id, { onDelete: 'cascade' }),
    relationship: text('relationship'),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: text('accepted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedByUserId: text('revoked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    invitedByUserId: text('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invitations_token_hash_unique').on(table.tokenHash),
    index('invitations_org_created_idx').on(table.organizationId, table.createdAt),
    index('invitations_org_email_idx').on(table.organizationId, table.email),
    index('invitations_org_member_idx').on(table.organizationId, table.memberId),
  ],
);
