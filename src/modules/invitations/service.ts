import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, gt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  invitations,
  memberGuardians,
  members,
  organizations,
  roles,
  userRoles,
  users,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import { normalizeEmail, isUuid } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { getAuth } from '@/modules/auth/auth';
import { isRoleKey, type RoleKey } from '@/modules/auth/permissions';
import { emitInvitationSent, emitWelcome } from '@/modules/notifications/events';
import { getOrganizationSettings } from '@/modules/organizations/settings';
import { requirePermission, type OrgContext } from '@/modules/organizations/context';
import { memberCategory } from '@/modules/members/validation';
import type { Member } from '@/modules/members/service';
import { getDateKeyInTimeZone } from '@/lib/dates';
import {
  INVITATION_TTL_DAYS,
  buildInvitationUrl,
  generateInvitationToken,
  hashInvitationToken,
  invitationExpiry,
} from './tokens';
import {
  acceptInvitationSchema,
  createGuardianInvitationSchema,
  createInvitationSchema,
  createMemberInvitationSchema,
  createStaffInvitationSchema,
  listInvitationsQuerySchema,
  PRIVILEGED_INVITE_ROLES,
  type AcceptInvitationInput,
  type CreateInvitationInput,
  type InvitationKind,
  type InvitationStatus,
  type ListInvitationsQuery,
  type StaffInviteRole,
} from './validation';

export type Invitation = typeof invitations.$inferSelect;

export type InvitationActor = Pick<
  OrgContext,
  'organizationId' | 'user' | 'roles' | 'permissions'
> & {
  organization?: { name: string };
  settings?: Pick<OrgContext['settings'], 'locale' | 'timezone'>;
};

const DEFAULT_TIME_ZONE = 'America/Bogota';

/** Invitation state derived from timestamps (expiry is evaluated at read time). */
export function deriveInvitationStatus(
  invitation: Pick<Invitation, 'acceptedAt' | 'revokedAt' | 'expiresAt'>,
  now: Date = new Date(),
): InvitationStatus {
  if (invitation.acceptedAt) return 'accepted';
  if (invitation.revokedAt) return 'revoked';
  if (invitation.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

function invalidInvitation(): AppError {
  return new AppError('La invitación no es válida.', { code: 'INVITATION_INVALID', status: 404 });
}

function assertInvitationUsable(invitation: Invitation, now: Date): void {
  if (invitation.acceptedAt) {
    throw new AppError('Esta invitación ya fue utilizada.', {
      code: 'INVITATION_USED',
      status: 409,
    });
  }
  if (invitation.revokedAt) {
    throw new AppError('Esta invitación fue revocada. Solicita una nueva al club.', {
      code: 'INVITATION_REVOKED',
      status: 410,
    });
  }
  if (invitation.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('Esta invitación ha expirado. Solicita una nueva al club.', {
      code: 'INVITATION_EXPIRED',
      status: 410,
    });
  }
}

/** Invitation fields safe to expose to staff UIs and API clients (never the token hash). */
export interface SafeInvitation {
  id: string;
  email: string;
  kind: InvitationKind;
  intendedRole: string;
  memberId: string | null;
  relationship: string | null;
  status: InvitationStatus;
  expiresAt: Date;
  acceptedAt: Date | null;
  acceptedByUserId: string | null;
  revokedAt: Date | null;
  invitedByUserId: string | null;
  invitedByName: string | null;
  memberName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function toSafeInvitation(
  invitation: Invitation,
  extras: { invitedByName?: string | null; memberName?: string | null; now?: Date } = {},
): SafeInvitation {
  return {
    id: invitation.id,
    email: invitation.email,
    kind: invitation.kind,
    intendedRole: invitation.intendedRole,
    memberId: invitation.memberId,
    relationship: invitation.relationship,
    status: deriveInvitationStatus(invitation, extras.now),
    expiresAt: invitation.expiresAt,
    acceptedAt: invitation.acceptedAt,
    acceptedByUserId: invitation.acceptedByUserId,
    revokedAt: invitation.revokedAt,
    invitedByUserId: invitation.invitedByUserId,
    invitedByName: extras.invitedByName ?? null,
    memberName: extras.memberName ?? null,
    createdAt: invitation.createdAt,
    updatedAt: invitation.updatedAt,
  };
}

/** Invitation created/resend result: the raw token is returned exactly once. */
export interface CreatedInvitation {
  invitation: SafeInvitation;
  token: string;
  inviteUrl: string;
}

function requesterName(ctx: InvitationActor): string | null {
  return 'name' in ctx.user && typeof ctx.user.name === 'string' ? ctx.user.name : null;
}

function inviteUrlFor(token: string): string {
  return buildInvitationUrl(token, getServerEnv().BETTER_AUTH_URL);
}

function invitationLocale(ctx: InvitationActor): string {
  return ctx.settings?.locale ?? 'es-CO';
}

function requireInvitePermission(ctx: InvitationActor, kind: InvitationKind): void {
  requirePermission(
    ctx,
    kind === 'staff' ? 'invitations:invite_staff' : 'invitations:invite_members',
  );
}

async function findUserByEmail(executor: DbExecutor, email: string) {
  const [user] = await executor
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  return user ?? null;
}

async function assertNoPendingInvitation(
  executor: DbExecutor,
  organizationId: string,
  email: string,
  now: Date,
): Promise<void> {
  const [pending] = await executor
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.organizationId, organizationId),
        eq(invitations.email, email),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, now),
      ),
    )
    .limit(1);
  if (pending) {
    throw new ConflictError(
      'Ya hay una invitación vigente para este correo electrónico. Puedes reenviarla o revocarla.',
    );
  }
}

async function loadMemberInOrg(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<Member> {
  if (!isUuid(memberId)) throw new NotFoundError('No se encontró el miembro solicitado.');
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  if (!member) throw new NotFoundError('No se encontró el miembro solicitado.');
  return member;
}

function memberDisplayName(member: Pick<Member, 'firstName' | 'lastName'>): string {
  return `${member.firstName} ${member.lastName}`.trim();
}

function memberToday(ctx: InvitationActor): string {
  return getDateKeyInTimeZone(new Date(), ctx.settings?.timezone ?? DEFAULT_TIME_ZONE);
}

const INVITATION_ROLE_LABELS: Record<InvitationKind, string> = {
  member: 'miembro del club',
  guardian: 'acudiente',
  staff: 'personal del club',
};

/**
 * Create the invitation email delivery (via the notification outbox) inside
 * the invitation transaction. Invitees have no account yet, so there is no
 * in-app inbox row; the delivery is queued for the worker or recorded as
 * skipped when no email provider is configured.
 */
async function enqueueInvitationNotification(
  executor: DbExecutor,
  input: {
    organizationId: string;
    organizationName: string;
    invitationId: string;
    email: string;
    kind: InvitationKind;
    locale: string;
    tokenHash: string;
    inviteUrl: string;
    expiresAt: Date;
    memberName: string | null;
  },
): Promise<void> {
  await emitInvitationSent(executor, {
    organizationId: input.organizationId,
    invitationId: input.invitationId,
    email: input.email,
    inviteUrl: input.inviteUrl,
    expiresAt: input.expiresAt,
    roleLabel: INVITATION_ROLE_LABELS[input.kind] ?? 'miembro del club',
    recipientName: input.memberName,
    locale: input.locale,
    dedupeKey: `invitation:${input.invitationId}:${input.tokenHash.slice(0, 16)}`,
  });
}

/** Create a member invitation for an adult member profile without an account. */
export async function createMemberInvitation(
  ctx: InvitationActor,
  input: { memberId: string; email?: string | null },
): Promise<CreatedInvitation> {
  requireInvitePermission(ctx, 'member');
  const parsed = createMemberInvitationSchema.parse(input);
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const member = await loadMemberInOrg(tx, ctx.organizationId, parsed.memberId);
    if (member.userId) {
      throw new ConflictError('Este miembro ya tiene una cuenta vinculada.');
    }
    if (memberCategory(member.birthDate, memberToday(ctx)) !== 'adult') {
      throw new ValidationError(
        'Los miembros menores de edad no reciben invitación directa; invita a un acudiente.',
        [{ path: 'memberId', message: 'El miembro es menor de edad.' }],
      );
    }
    const email = normalizeEmail(parsed.email ?? member.email ?? '');
    if (!email) {
      throw new ValidationError(
        'El miembro no tiene correo electrónico; ingresa uno para enviar la invitación.',
        [{ path: 'email', message: 'Ingresa un correo electrónico.' }],
      );
    }

    const existingUser = await findUserByEmail(tx, email);
    if (existingUser) {
      throw new ConflictError(
        'Ya existe una cuenta con este correo electrónico. Si es el miembro, vincula la cuenta o usa otro correo.',
      );
    }
    await assertNoPendingInvitation(tx, ctx.organizationId, email, now);

    const token = generateInvitationToken();
    const tokenHash = hashInvitationToken(token);
    const expiresAt = invitationExpiry(now, INVITATION_TTL_DAYS);
    const [row] = await tx
      .insert(invitations)
      .values({
        organizationId: ctx.organizationId,
        email,
        kind: 'member',
        intendedRole: 'member',
        memberId: member.id,
        tokenHash,
        expiresAt,
        invitedByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear la invitación.');

    if (!member.email) {
      await tx
        .update(members)
        .set({ email, updatedAt: now })
        .where(and(eq(members.id, member.id), eq(members.organizationId, ctx.organizationId)));
    }

    const inviteUrl = inviteUrlFor(token);
    await logAudit(
      ctx,
      'invitation.create',
      { type: 'invitation', id: row.id },
      {
        after: {
          email,
          kind: row.kind,
          intendedRole: row.intendedRole,
          memberId: row.memberId,
          expiresAt: expiresAt.toISOString(),
        },
      },
      tx,
    );
    await enqueueInvitationNotification(tx, {
      organizationId: ctx.organizationId,
      organizationName: ctx.organization?.name ?? '',
      invitationId: row.id,
      email,
      kind: 'member',
      locale: invitationLocale(ctx),
      tokenHash,
      inviteUrl,
      expiresAt,
      memberName: memberDisplayName(member),
    });

    return {
      invitation: toSafeInvitation(row, {
        invitedByName: requesterName(ctx),
        memberName: memberDisplayName(member),
        now,
      }),
      token,
      inviteUrl,
    };
  });
}

/** Create a guardian invitation for a junior member (pending link is created if missing). */
export async function createGuardianInvitation(
  ctx: InvitationActor,
  input: { memberId: string; email: string; relationship: string },
): Promise<CreatedInvitation> {
  requireInvitePermission(ctx, 'guardian');
  const parsed = createGuardianInvitationSchema.parse(input);
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const member = await loadMemberInOrg(tx, ctx.organizationId, parsed.memberId);
    if (memberCategory(member.birthDate, memberToday(ctx)) !== 'junior') {
      throw new ValidationError('Solo los miembros menores de edad pueden tener acudientes.', [
        { path: 'memberId', message: 'El miembro debe ser menor de edad.' },
      ]);
    }

    const existingUser = await findUserByEmail(tx, parsed.email);
    if (existingUser) {
      throw new ConflictError(
        'Ya existe una cuenta con este correo electrónico; vincula al acudiente directamente desde el perfil del miembro.',
      );
    }
    await assertNoPendingInvitation(tx, ctx.organizationId, parsed.email, now);

    // Ensure a pending guardian link exists for the junior (idempotent).
    const [pendingLink] = await tx
      .select()
      .from(memberGuardians)
      .where(
        and(
          eq(memberGuardians.organizationId, ctx.organizationId),
          eq(memberGuardians.memberId, member.id),
          sql`lower(${memberGuardians.guardianEmail}) = ${parsed.email}`,
        ),
      )
      .limit(1);
    if (pendingLink) {
      if (pendingLink.guardianUserId) {
        throw new ConflictError('Este acudiente ya está vinculado al miembro.');
      }
      await tx
        .update(memberGuardians)
        .set({ relationship: parsed.relationship, updatedAt: now })
        .where(eq(memberGuardians.id, pendingLink.id));
    } else {
      await tx.insert(memberGuardians).values({
        organizationId: ctx.organizationId,
        memberId: member.id,
        guardianEmail: parsed.email,
        relationship: parsed.relationship,
        createdAt: now,
        updatedAt: now,
      });
    }

    const token = generateInvitationToken();
    const tokenHash = hashInvitationToken(token);
    const expiresAt = invitationExpiry(now, INVITATION_TTL_DAYS);
    const [row] = await tx
      .insert(invitations)
      .values({
        organizationId: ctx.organizationId,
        email: parsed.email,
        kind: 'guardian',
        intendedRole: 'member',
        memberId: member.id,
        relationship: parsed.relationship,
        tokenHash,
        expiresAt,
        invitedByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear la invitación.');

    const inviteUrl = inviteUrlFor(token);
    await logAudit(
      ctx,
      'invitation.create',
      { type: 'invitation', id: row.id },
      {
        after: {
          email: row.email,
          kind: row.kind,
          intendedRole: row.intendedRole,
          memberId: row.memberId,
          relationship: row.relationship,
          expiresAt: expiresAt.toISOString(),
        },
      },
      tx,
    );
    await enqueueInvitationNotification(tx, {
      organizationId: ctx.organizationId,
      organizationName: ctx.organization?.name ?? '',
      invitationId: row.id,
      email: parsed.email,
      kind: 'guardian',
      locale: invitationLocale(ctx),
      tokenHash,
      inviteUrl,
      expiresAt,
      memberName: memberDisplayName(member),
    });

    return {
      invitation: toSafeInvitation(row, {
        invitedByName: requesterName(ctx),
        memberName: memberDisplayName(member),
        now,
      }),
      token,
      inviteUrl,
    };
  });
}

/** Create a staff invitation for a staff role. Granting `admin` needs `roles:assign`. */
export async function createStaffInvitation(
  ctx: InvitationActor,
  input: { email: string; roleKey: StaffInviteRole },
): Promise<CreatedInvitation> {
  requireInvitePermission(ctx, 'staff');
  const parsed = createStaffInvitationSchema.parse(input);
  if (PRIVILEGED_INVITE_ROLES.includes(parsed.roleKey)) {
    requirePermission(ctx, 'roles:assign');
  }
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const existingUser = await findUserByEmail(tx, parsed.email);
    if (existingUser) {
      throw new ConflictError(
        'Ya existe una cuenta con este correo electrónico; asigna el rol directamente en la lista de usuarios.',
      );
    }
    await assertNoPendingInvitation(tx, ctx.organizationId, parsed.email, now);

    const token = generateInvitationToken();
    const tokenHash = hashInvitationToken(token);
    const expiresAt = invitationExpiry(now, INVITATION_TTL_DAYS);
    const [row] = await tx
      .insert(invitations)
      .values({
        organizationId: ctx.organizationId,
        email: parsed.email,
        kind: 'staff',
        intendedRole: parsed.roleKey,
        tokenHash,
        expiresAt,
        invitedByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear la invitación.');

    const inviteUrl = inviteUrlFor(token);
    await logAudit(
      ctx,
      'invitation.create',
      { type: 'invitation', id: row.id },
      {
        after: {
          email: row.email,
          kind: row.kind,
          intendedRole: row.intendedRole,
          expiresAt: expiresAt.toISOString(),
        },
      },
      tx,
    );
    await enqueueInvitationNotification(tx, {
      organizationId: ctx.organizationId,
      organizationName: ctx.organization?.name ?? '',
      invitationId: row.id,
      email: parsed.email,
      kind: 'staff',
      locale: invitationLocale(ctx),
      tokenHash,
      inviteUrl,
      expiresAt,
      memberName: null,
    });

    return {
      invitation: toSafeInvitation(row, { invitedByName: requesterName(ctx), now }),
      token,
      inviteUrl,
    };
  });
}

/** Generic invitation creation used by POST /invitations. */
export async function createInvitation(
  ctx: InvitationActor,
  input: CreateInvitationInput,
): Promise<CreatedInvitation> {
  const parsed = createInvitationSchema.parse(input);
  switch (parsed.kind) {
    case 'member':
      return createMemberInvitation(ctx, { memberId: parsed.memberId, email: parsed.email });
    case 'guardian':
      return createGuardianInvitation(ctx, {
        memberId: parsed.memberId,
        email: parsed.email,
        relationship: parsed.relationship,
      });
    case 'staff':
      return createStaffInvitation(ctx, { email: parsed.email, roleKey: parsed.roleKey });
  }
}

async function loadInvitationInOrg(
  executor: DbExecutor,
  organizationId: string,
  invitationId: string,
): Promise<Invitation> {
  if (!isUuid(invitationId)) throw new NotFoundError('No se encontró la invitación solicitada.');
  const [row] = await executor
    .select()
    .from(invitations)
    .where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError('No se encontró la invitación solicitada.');
  return row;
}

async function memberNameFor(
  executor: DbExecutor,
  organizationId: string,
  memberId: string | null,
): Promise<string | null> {
  if (!memberId) return null;
  const [member] = await executor
    .select({ firstName: members.firstName, lastName: members.lastName })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
    .limit(1);
  return member ? memberDisplayName(member) : null;
}

/**
 * Reissue an invitation token and expiry window. The previous link stops
 * working immediately because only the latest hash is stored.
 */
export async function resendInvitation(
  ctx: InvitationActor,
  invitationId: string,
): Promise<CreatedInvitation> {
  if (!isUuid(invitationId)) throw new NotFoundError('No se encontró la invitación solicitada.');
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const existing = await loadInvitationInOrg(tx, ctx.organizationId, invitationId);
    requireInvitePermission(ctx, existing.kind);
    if (
      existing.kind === 'staff' &&
      PRIVILEGED_INVITE_ROLES.includes(existing.intendedRole as StaffInviteRole)
    ) {
      requirePermission(ctx, 'roles:assign');
    }
    if (existing.acceptedAt) {
      throw new ConflictError('La invitación ya fue aceptada.');
    }
    if (existing.revokedAt) {
      throw new ConflictError('La invitación fue revocada; crea una nueva invitación.');
    }

    let memberName: string | null = null;
    if (existing.memberId) {
      const member = await loadMemberInOrg(tx, ctx.organizationId, existing.memberId);
      memberName = memberDisplayName(member);
      if (existing.kind === 'member') {
        if (member.userId) throw new ConflictError('Este miembro ya tiene una cuenta vinculada.');
        if (memberCategory(member.birthDate, memberToday(ctx)) !== 'adult') {
          throw new ConflictError('El miembro ya no cumple las condiciones para esta invitación.');
        }
      }
      if (existing.kind === 'guardian') {
        if (memberCategory(member.birthDate, memberToday(ctx)) !== 'junior') {
          throw new ConflictError(
            'El miembro ya no es menor de edad; crea una invitación adecuada.',
          );
        }
        // Recreate the pending guardian link if it was removed meanwhile.
        const [pendingLink] = await tx
          .select()
          .from(memberGuardians)
          .where(
            and(
              eq(memberGuardians.organizationId, ctx.organizationId),
              eq(memberGuardians.memberId, member.id),
              sql`lower(${memberGuardians.guardianEmail}) = ${existing.email}`,
            ),
          )
          .limit(1);
        if (!pendingLink) {
          await tx.insert(memberGuardians).values({
            organizationId: ctx.organizationId,
            memberId: member.id,
            guardianEmail: existing.email,
            relationship: existing.relationship ?? 'Acudiente',
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }

    const token = generateInvitationToken();
    const tokenHash = hashInvitationToken(token);
    const expiresAt = invitationExpiry(now, INVITATION_TTL_DAYS);
    const [row] = await tx
      .update(invitations)
      .set({ tokenHash, expiresAt, updatedAt: now })
      .where(
        and(
          eq(invitations.id, existing.id),
          eq(invitations.organizationId, ctx.organizationId),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
        ),
      )
      .returning();
    if (!row) throw new ConflictError('La invitación cambió de estado; recarga la lista.');

    const inviteUrl = inviteUrlFor(token);
    await logAudit(
      ctx,
      'invitation.resend',
      { type: 'invitation', id: row.id },
      { after: { email: row.email, kind: row.kind, expiresAt: expiresAt.toISOString() } },
      tx,
    );
    await enqueueInvitationNotification(tx, {
      organizationId: ctx.organizationId,
      organizationName: ctx.organization?.name ?? '',
      invitationId: row.id,
      email: row.email,
      kind: row.kind,
      locale: invitationLocale(ctx),
      tokenHash,
      inviteUrl,
      expiresAt,
      memberName,
    });

    return {
      invitation: toSafeInvitation(row, { invitedByName: requesterName(ctx), memberName, now }),
      token,
      inviteUrl,
    };
  });
}

/** Revoke a pending invitation. Accepted invitations cannot be revoked. */
export async function revokeInvitation(
  ctx: InvitationActor,
  invitationId: string,
): Promise<SafeInvitation> {
  if (!isUuid(invitationId)) throw new NotFoundError('No se encontró la invitación solicitada.');
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const existing = await loadInvitationInOrg(tx, ctx.organizationId, invitationId);
    requireInvitePermission(ctx, existing.kind);
    if (existing.acceptedAt) {
      throw new ConflictError('La invitación ya fue aceptada y no se puede revocar.');
    }
    const memberName = await memberNameFor(tx, ctx.organizationId, existing.memberId);
    if (existing.revokedAt) {
      return toSafeInvitation(existing, { invitedByName: requesterName(ctx), memberName, now });
    }

    const [row] = await tx
      .update(invitations)
      .set({ revokedAt: now, revokedByUserId: ctx.user.id, updatedAt: now })
      .where(
        and(eq(invitations.id, existing.id), eq(invitations.organizationId, ctx.organizationId)),
      )
      .returning();
    if (!row) throw new NotFoundError('No se encontró la invitación solicitada.');

    if (row.kind === 'guardian' && row.memberId) {
      await tx
        .delete(memberGuardians)
        .where(
          and(
            eq(memberGuardians.organizationId, ctx.organizationId),
            eq(memberGuardians.memberId, row.memberId),
            isNull(memberGuardians.guardianUserId),
            sql`lower(${memberGuardians.guardianEmail}) = ${row.email}`,
          ),
        );
    }

    await logAudit(
      ctx,
      'invitation.revoke',
      { type: 'invitation', id: row.id },
      { before: { email: row.email, kind: row.kind, memberId: row.memberId } },
      tx,
    );
    return toSafeInvitation(row, { invitedByName: requesterName(ctx), memberName, now });
  });
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** List invitations for staff. Roles without `invitations:invite_staff` never see staff invites. */
export async function listInvitations(
  ctx: InvitationActor,
  query: Partial<ListInvitationsQuery> = {},
): Promise<SafeInvitation[]> {
  const canInviteMembers = ctx.permissions.includes('invitations:invite_members');
  const canInviteStaff = ctx.permissions.includes('invitations:invite_staff');
  if (!canInviteMembers && !canInviteStaff) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'invitations:invite_members' },
    });
  }
  const parsed = listInvitationsQuerySchema.parse(query);
  const now = new Date();
  const conditions = [eq(invitations.organizationId, ctx.organizationId)];

  if (!canInviteStaff) {
    conditions.push(inArray(invitations.kind, ['member', 'guardian']));
  }
  if (parsed.kind) conditions.push(eq(invitations.kind, parsed.kind));
  if (parsed.q) {
    conditions.push(sql`${invitations.email} ilike ${`%${escapeLike(parsed.q)}%`}`);
  }
  switch (parsed.status) {
    case 'pending':
      conditions.push(
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, now),
      );
      break;
    case 'expired':
      conditions.push(
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        lte(invitations.expiresAt, now),
      );
      break;
    case 'accepted':
      conditions.push(isNotNull(invitations.acceptedAt));
      break;
    case 'revoked':
      conditions.push(isNotNull(invitations.revokedAt));
      break;
    case undefined:
      break;
  }

  const inviter = alias(users, 'inviter');
  const rows = await getDb()
    .select({
      invitation: invitations,
      invitedByName: inviter.name,
      memberFirstName: members.firstName,
      memberLastName: members.lastName,
    })
    .from(invitations)
    .leftJoin(inviter, eq(inviter.id, invitations.invitedByUserId))
    .leftJoin(
      members,
      and(
        eq(members.id, invitations.memberId),
        eq(members.organizationId, invitations.organizationId),
      ),
    )
    .where(and(...conditions))
    .orderBy(desc(invitations.createdAt), asc(invitations.id))
    .limit(200);

  return rows.map((row) =>
    toSafeInvitation(row.invitation, {
      invitedByName: row.invitedByName,
      memberName:
        row.memberFirstName && row.memberLastName
          ? `${row.memberFirstName} ${row.memberLastName}`.trim()
          : null,
      now,
    }),
  );
}

/** Public info shown on the invitation acceptance page (no secrets, no token hash). */
export interface PublicInvitationInfo {
  status: InvitationStatus | 'invalid';
  email: string | null;
  kind: InvitationKind | null;
  intendedRole: string | null;
  organizationName: string | null;
  memberName: string | null;
  relationship: string | null;
  expiresAt: Date | null;
}

export async function getInvitationPublicInfo(token: string): Promise<PublicInvitationInfo> {
  const empty: PublicInvitationInfo = {
    status: 'invalid',
    email: null,
    kind: null,
    intendedRole: null,
    organizationName: null,
    memberName: null,
    relationship: null,
    expiresAt: null,
  };
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return empty;

  const tokenHash = hashInvitationToken(token);
  const [row] = await getDb()
    .select({
      invitation: invitations,
      organizationName: organizations.name,
      memberFirstName: members.firstName,
      memberLastName: members.lastName,
    })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .leftJoin(
      members,
      and(
        eq(members.id, invitations.memberId),
        eq(members.organizationId, invitations.organizationId),
      ),
    )
    .where(eq(invitations.tokenHash, tokenHash))
    .limit(1);
  if (!row) return empty;

  return {
    status: deriveInvitationStatus(row.invitation),
    email: row.invitation.email,
    kind: row.invitation.kind,
    intendedRole: row.invitation.intendedRole,
    organizationName: row.organizationName,
    memberName:
      row.memberFirstName && row.memberLastName
        ? `${row.memberFirstName} ${row.memberLastName}`.trim()
        : null,
    relationship: row.invitation.relationship,
    expiresAt: row.invitation.expiresAt,
  };
}

export interface AcceptInvitationResult {
  userId: string;
  email: string;
  organizationId: string;
  kind: InvitationKind;
  roleKey: RoleKey;
  memberId: string | null;
}

function mapSignUpError(error: unknown): never {
  const body = (error as { body?: { code?: string; message?: string } } | null)?.body;
  const code = body?.code ?? (error as { code?: string } | null)?.code;
  if (
    code === 'USER_ALREADY_EXISTS' ||
    code === 'EMAIL_ALREADY_EXISTS' ||
    (typeof body?.message === 'string' && /already exists/i.test(body.message))
  ) {
    throw new ConflictError(
      'Ya existe una cuenta con este correo electrónico. Inicia sesión para continuar.',
    );
  }
  throw error;
}

/**
 * Accept an invitation: validate token state, create the Better Auth user
 * (password hashed by Better Auth), assign the role and link the member
 * profile or junior guardian rows atomically. A failed transaction rolls back
 * the freshly created identity so the token stays usable.
 */
export async function acceptInvitation(
  token: string,
  input: AcceptInvitationInput,
): Promise<AcceptInvitationResult> {
  const parsed = acceptInvitationSchema.parse(input);
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
    throw invalidInvitation();
  }
  const tokenHash = hashInvitationToken(token);
  const db = getDb();
  const [invitation] = await db
    .select()
    .from(invitations)
    .where(eq(invitations.tokenHash, tokenHash))
    .limit(1);
  if (!invitation) throw invalidInvitation();
  assertInvitationUsable(invitation, new Date());

  const existingUser = await findUserByEmail(db, invitation.email);
  if (existingUser) {
    throw new ConflictError(
      'Ya existe una cuenta con este correo electrónico. Inicia sesión para continuar.',
    );
  }

  let createdUserId: string | null = null;
  try {
    const signUp = await getAuth().api.signUpEmail({
      body: { name: parsed.name, email: invitation.email, password: parsed.password },
    });
    createdUserId = signUp.user.id;
  } catch (error) {
    mapSignUpError(error);
  }

  const userId = createdUserId;
  try {
    return await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(invitations)
        .where(eq(invitations.id, invitation.id))
        .limit(1)
        .for('update');
      if (!locked) throw invalidInvitation();
      const now = new Date();
      assertInvitationUsable(locked, now);
      if (!isRoleKey(locked.intendedRole)) {
        throw new AppError('La invitación hace referencia a un rol no configurado.', {
          code: 'INVITATION_INVALID',
          status: 409,
        });
      }
      const roleKey = locked.intendedRole;

      const [roleRow] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.organizationId, locked.organizationId), eq(roles.key, roleKey)))
        .limit(1);
      if (!roleRow) {
        throw new AppError('La invitación hace referencia a un rol no configurado.', {
          code: 'INVITATION_INVALID',
          status: 409,
        });
      }

      await tx
        .update(invitations)
        .set({ acceptedAt: now, acceptedByUserId: userId, updatedAt: now })
        .where(eq(invitations.id, locked.id));

      await tx
        .insert(userRoles)
        .values({ organizationId: locked.organizationId, userId, roleId: roleRow.id })
        .onConflictDoNothing();

      if (locked.kind === 'member') {
        if (!locked.memberId) throw invalidInvitation();
        const [member] = await tx
          .select()
          .from(members)
          .where(
            and(eq(members.id, locked.memberId), eq(members.organizationId, locked.organizationId)),
          )
          .limit(1)
          .for('update');
        if (!member) throw invalidInvitation();
        if (member.userId) throw new ConflictError('Este miembro ya tiene una cuenta vinculada.');
        await tx
          .update(members)
          .set({ userId, email: member.email ?? locked.email, updatedAt: now })
          .where(and(eq(members.id, member.id), eq(members.organizationId, locked.organizationId)));
      } else if (locked.kind === 'guardian') {
        if (!locked.memberId) throw invalidInvitation();
        const [member] = await tx
          .select()
          .from(members)
          .where(
            and(eq(members.id, locked.memberId), eq(members.organizationId, locked.organizationId)),
          )
          .limit(1);
        if (!member) throw invalidInvitation();

        const [direct] = await tx
          .select()
          .from(memberGuardians)
          .where(
            and(
              eq(memberGuardians.organizationId, locked.organizationId),
              eq(memberGuardians.memberId, locked.memberId),
              eq(memberGuardians.guardianUserId, userId),
            ),
          )
          .limit(1);
        if (direct) {
          // Remove a stale pending email row so the unique index stays clean.
          await tx
            .delete(memberGuardians)
            .where(
              and(
                eq(memberGuardians.organizationId, locked.organizationId),
                eq(memberGuardians.memberId, locked.memberId),
                eq(memberGuardians.guardianEmail, locked.email),
              ),
            );
        } else {
          const [pending] = await tx
            .select()
            .from(memberGuardians)
            .where(
              and(
                eq(memberGuardians.organizationId, locked.organizationId),
                eq(memberGuardians.memberId, locked.memberId),
                sql`lower(${memberGuardians.guardianEmail}) = ${locked.email}`,
              ),
            )
            .limit(1)
            .for('update');
          if (pending) {
            await tx
              .update(memberGuardians)
              .set({
                guardianUserId: userId,
                guardianEmail: locked.email,
                relationship: locked.relationship ?? pending.relationship,
                updatedAt: now,
              })
              .where(eq(memberGuardians.id, pending.id));
          } else {
            await tx.insert(memberGuardians).values({
              organizationId: locked.organizationId,
              memberId: locked.memberId,
              guardianUserId: userId,
              guardianEmail: locked.email,
              relationship: locked.relationship ?? 'Acudiente',
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }

      await logAudit(
        { organizationId: locked.organizationId, user: { id: userId } },
        'invitation.accept',
        { type: 'invitation', id: locked.id },
        {
          email: locked.email,
          kind: locked.kind,
          roleKey,
          memberId: locked.memberId,
          userId,
        },
        tx,
      );

      const [settings, [createdUser]] = await Promise.all([
        getOrganizationSettings(locked.organizationId, tx),
        tx
          .select({ name: users.name, email: users.email, locale: users.locale })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1),
      ]);
      await emitWelcome(
        tx,
        { organizationId: locked.organizationId, settings },
        {
          userId,
          name: createdUser?.name ?? parsed.name,
          email: createdUser?.email ?? locked.email,
          locale: createdUser?.locale ?? settings.locale,
        },
      );

      return {
        userId,
        email: locked.email,
        organizationId: locked.organizationId,
        kind: locked.kind,
        roleKey,
        memberId: locked.memberId,
      };
    });
  } catch (error) {
    // Compensate: the identity was created outside the transaction. Deleting
    // it cascades accounts/sessions and leaves the invitation usable.
    try {
      await db.delete(users).where(eq(users.id, userId));
    } catch (cleanupError) {
      console.error('[invitations] Failed to roll back user after accept failure', cleanupError);
    }
    throw error;
  }
}
