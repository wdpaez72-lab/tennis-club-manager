import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { memberGuardians, members, roles, userRoles, users } from '@/db/schema';
import { getDb, isUniqueViolation, type DbExecutor } from '@/lib/db';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { isUuid } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import type { OrgContext } from '@/modules/organizations/context';
import {
  adultCutoffDate,
  calculateAge,
  createMemberSchema,
  linkGuardianSchema,
  listMembersQuerySchema,
  memberCategory,
  updateMemberSchema,
  type CreateMemberInput,
  type LinkGuardianInput,
  type ListMembersQuery,
  type MemberCategory,
  type MemberStatus,
  type UpdateMemberInput,
} from './validation';

export type Member = typeof members.$inferSelect;
export type MemberGuardian = typeof memberGuardians.$inferSelect;

/** Minimal actor shape needed by member services (full OrgContext works too). */
export type MemberActor = Pick<OrgContext, 'organizationId' | 'user' | 'roles' | 'permissions'> & {
  settings?: Pick<OrgContext['settings'], 'timezone'>;
};

/** Roles that can see and manage every member profile in the club. Coaches are
 * intentionally excluded: they only see students enrolled in their sessions
 * (enrollments arrive in Phase 3). Members only ever see their own scope. */
export const CLUB_WIDE_MEMBER_ROLES = ['admin', 'club_manager', 'front_desk', 'finance'] as const;

const DEFAULT_TIME_ZONE = 'America/Bogota';

export function hasClubWideMemberScope(ctx: Pick<MemberActor, 'roles' | 'permissions'>): boolean {
  return (
    ctx.permissions.includes('members:view') &&
    ctx.roles.some((role) => (CLUB_WIDE_MEMBER_ROLES as readonly string[]).includes(role))
  );
}

export function canViewMedicalNotes(ctx: Pick<MemberActor, 'permissions'>): boolean {
  return ctx.permissions.includes('members:view_medical');
}

function todayIn(ctx: Pick<MemberActor, 'settings'>): string {
  return getDateKeyInTimeZone(new Date(), ctx.settings?.timezone ?? DEFAULT_TIME_ZONE);
}

function requireClubWide(
  ctx: MemberActor,
  permission: 'members:manage' | 'guardians:manage',
): void {
  if (!ctx.permissions.includes(permission) || !hasClubWideMemberScope(ctx)) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission },
    });
  }
}

/** Escape `%`, `_` and `\` for a literal ILIKE match (PostgreSQL default escape). */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export type MemberView = Omit<Member, 'medicalNotes' | 'notes'> & {
  fullName: string;
  category: MemberCategory;
  age: number;
  /** Present only when the actor holds `members:view_medical`. */
  medicalNotes?: string | null;
  /** Present only for club-wide staff (internal notes never reach the portal). */
  notes?: string | null;
  hasMedicalNotes: boolean;
  hasAccount: boolean;
};

function fullNameOf(member: Pick<Member, 'firstName' | 'lastName'>): string {
  return `${member.firstName} ${member.lastName}`.trim();
}

/**
 * Serialize a member row for the given actor: restricted medical notes are
 * omitted without `members:view_medical`, and internal notes are omitted for
 * non-staff (portal) views.
 */
export function toMemberView(ctx: MemberActor, member: Member, onDate = todayIn(ctx)): MemberView {
  const { medicalNotes, notes, ...base } = member;
  const view: MemberView = {
    ...base,
    fullName: fullNameOf(member),
    category: memberCategory(member.birthDate, onDate),
    age: Math.max(0, calculateAge(member.birthDate, onDate)),
    hasMedicalNotes: Boolean(medicalNotes && medicalNotes.trim() !== ''),
    hasAccount: Boolean(member.userId),
  };
  if (canViewMedicalNotes(ctx)) view.medicalNotes = medicalNotes;
  if (hasClubWideMemberScope(ctx)) view.notes = notes;
  return view;
}

/** Own-scope membership: the user's own profile and juniors they guard. */
export interface MemberScope {
  self: Member | null;
  juniors: Array<{ member: Member; relationship: string }>;
}

export async function getMemberScope(
  ctx: Pick<MemberActor, 'organizationId' | 'user'>,
  executor: DbExecutor = getDb(),
): Promise<MemberScope> {
  const [self] = await executor
    .select()
    .from(members)
    .where(and(eq(members.organizationId, ctx.organizationId), eq(members.userId, ctx.user.id)))
    .limit(1);

  const rows = await executor
    .select({ member: members, relationship: memberGuardians.relationship })
    .from(memberGuardians)
    .innerJoin(
      members,
      and(
        eq(members.id, memberGuardians.memberId),
        eq(members.organizationId, memberGuardians.organizationId),
      ),
    )
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.guardianUserId, ctx.user.id),
      ),
    )
    .orderBy(asc(members.firstName), asc(members.lastName));

  const seen = new Set<string>();
  const juniors: MemberScope['juniors'] = [];
  for (const row of rows) {
    if (seen.has(row.member.id)) continue;
    seen.add(row.member.id);
    juniors.push({ member: row.member, relationship: row.relationship });
  }

  return { self: self ?? null, juniors };
}

export interface AccessibleMemberSummary {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  birthDate: string;
  category: MemberCategory;
  age: number;
  status: MemberStatus;
  relationship: string | null;
  hasAccount: boolean;
}

function toAccessibleSummary(
  member: Member,
  relationship: string | null,
  onDate: string,
): AccessibleMemberSummary {
  return {
    id: member.id,
    firstName: member.firstName,
    lastName: member.lastName,
    fullName: fullNameOf(member),
    birthDate: member.birthDate,
    category: memberCategory(member.birthDate, onDate),
    age: Math.max(0, calculateAge(member.birthDate, onDate)),
    status: member.status,
    relationship,
    hasAccount: Boolean(member.userId),
  };
}

/**
 * Own-scope members for `GET /me` and the member portal: the user's own
 * member profile (if any) plus every junior linked to them as guardian.
 */
export async function listAccessibleMembers(
  ctx: Pick<MemberActor, 'organizationId' | 'user'> & {
    settings?: Pick<MemberActor, 'settings'>['settings'];
  },
  executor: DbExecutor = getDb(),
): Promise<{ self: AccessibleMemberSummary | null; juniors: AccessibleMemberSummary[] }> {
  const scope = await getMemberScope(ctx, executor);
  const today = todayIn(ctx);
  return {
    self: scope.self ? toAccessibleSummary(scope.self, null, today) : null,
    juniors: scope.juniors.map(({ member, relationship }) =>
      toAccessibleSummary(member, relationship, today),
    ),
  };
}

/** True when `ctx` may read `memberId`: club-wide staff, the member themself, or a linked guardian. */
export async function canAccessMember(
  ctx: Pick<MemberActor, 'organizationId' | 'user' | 'roles' | 'permissions'>,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<boolean> {
  if (!isUuid(memberId) || !ctx.permissions.includes('members:view')) return false;
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
    .limit(1);
  if (!member) return false;
  if (hasClubWideMemberScope(ctx)) return true;
  if (member.userId && member.userId === ctx.user.id) return true;

  const [link] = await executor
    .select({ id: memberGuardians.id })
    .from(memberGuardians)
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.memberId, memberId),
        eq(memberGuardians.guardianUserId, ctx.user.id),
      ),
    )
    .limit(1);
  return Boolean(link);
}

async function loadMemberForActor(
  ctx: MemberActor,
  memberId: string,
  executor: DbExecutor,
): Promise<{ member: Member; clubWide: boolean }> {
  if (!isUuid(memberId)) throw new NotFoundError('No se encontró el miembro solicitado.');
  if (!ctx.permissions.includes('members:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'members:view' },
    });
  }
  const [member] = await executor
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
    .limit(1);
  if (!member) throw new NotFoundError('No se encontró el miembro solicitado.');
  if (hasClubWideMemberScope(ctx)) return { member, clubWide: true };
  if (member.userId && member.userId === ctx.user.id) return { member, clubWide: false };

  const [link] = await executor
    .select({ id: memberGuardians.id })
    .from(memberGuardians)
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.memberId, member.id),
        eq(memberGuardians.guardianUserId, ctx.user.id),
      ),
    )
    .limit(1);
  if (!link) {
    // Out-of-scope records are reported as not found so their existence is not leaked.
    throw new NotFoundError('No se encontró el miembro solicitado.');
  }
  return { member, clubWide: false };
}

/** Fetch one member inside the actor's scope and redact restricted fields. */
export async function getMember(
  ctx: MemberActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<MemberView> {
  const { member } = await loadMemberForActor(ctx, memberId, executor);
  return toMemberView(ctx, member);
}

export interface MembersPage {
  items: Array<{
    id: string;
    firstName: string;
    lastName: string;
    fullName: string;
    birthDate: string;
    category: MemberCategory;
    age: number;
    email: string | null;
    phone: string | null;
    documentNumber: string | null;
    status: MemberStatus;
    joinedAt: string;
    hasAccount: boolean;
    guardianCount: number;
  }>;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * List members visible to the actor with search, status and category filters.
 * Club-wide staff see every member in the organization; other users only see
 * their own scope (self + linked juniors).
 */
export async function listMembers(
  ctx: MemberActor,
  query: Partial<ListMembersQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<MembersPage> {
  if (!ctx.permissions.includes('members:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'members:view' },
    });
  }
  const parsedQuery = listMembersQuerySchema.parse(query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const today = todayIn(ctx);

  const conditions = [eq(members.organizationId, ctx.organizationId)];

  if (!hasClubWideMemberScope(ctx)) {
    const guarded = exists(
      executor
        .select({ one: sql`1` })
        .from(memberGuardians)
        .where(
          and(
            eq(memberGuardians.organizationId, ctx.organizationId),
            eq(memberGuardians.memberId, members.id),
            eq(memberGuardians.guardianUserId, ctx.user.id),
          ),
        ),
    );
    conditions.push(or(eq(members.userId, ctx.user.id), guarded)!);
  }
  if (parsedQuery.status) conditions.push(eq(members.status, parsedQuery.status));
  if (parsedQuery.category === 'adult') {
    conditions.push(lte(members.birthDate, adultCutoffDate(today)));
  } else if (parsedQuery.category === 'junior') {
    conditions.push(gt(members.birthDate, adultCutoffDate(today)));
  }
  if (parsedQuery.q) {
    const term = `%${escapeLike(parsedQuery.q)}%`;
    const fullName = sql`${members.firstName} || ' ' || ${members.lastName}`;
    conditions.push(
      or(
        ilike(members.firstName, term),
        ilike(members.lastName, term),
        ilike(fullName, term),
        ilike(members.email, term),
        ilike(members.documentNumber, term),
        ilike(members.phone, term),
      )!,
    );
  }

  const where = and(...conditions);
  const [totalRow] = await executor.select({ value: count() }).from(members).where(where);
  const rows = await executor
    .select()
    .from(members)
    .where(where)
    .orderBy(asc(members.lastName), asc(members.firstName), asc(members.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const guardianCounts = new Map<string, number>();
  if (rows.length > 0) {
    const ids = rows.map((row) => row.id);
    const counts = await executor
      .select({ memberId: memberGuardians.memberId, value: count() })
      .from(memberGuardians)
      .where(
        and(
          eq(memberGuardians.organizationId, ctx.organizationId),
          inArray(memberGuardians.memberId, ids),
        ),
      )
      .groupBy(memberGuardians.memberId);
    for (const row of counts) guardianCounts.set(row.memberId, row.value);
  }

  return {
    items: rows.map((row) => ({
      id: row.id,
      firstName: row.firstName,
      lastName: row.lastName,
      fullName: fullNameOf(row),
      birthDate: row.birthDate,
      category: memberCategory(row.birthDate, today),
      age: Math.max(0, calculateAge(row.birthDate, today)),
      email: row.email,
      phone: row.phone,
      documentNumber: row.documentNumber,
      status: row.status,
      joinedAt: row.joinedAt,
      hasAccount: Boolean(row.userId),
      guardianCount: guardianCounts.get(row.id) ?? 0,
    })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/** Fields safe to store in the audit trail (restricted medical notes are never copied). */
function auditSnapshot(member: Member): Record<string, unknown> {
  const { medicalNotes, notes, createdAt, updatedAt, ...rest } = member;
  void createdAt;
  void updatedAt;
  return {
    ...rest,
    hasMedicalNotes: Boolean(medicalNotes && medicalNotes.trim() !== ''),
    hasNotes: Boolean(notes && notes.trim() !== ''),
  };
}

/** Create a member profile (staff with `members:manage` and club-wide scope). */
export async function createMember(
  ctx: MemberActor,
  input: CreateMemberInput,
): Promise<MemberView> {
  requireClubWide(ctx, 'members:manage');
  const parsed = createMemberSchema.parse(input);
  const today = todayIn(ctx);

  if (parsed.birthDate > today) {
    throw new ValidationError('La fecha de nacimiento no puede ser futura.', [
      { path: 'birthDate', message: 'La fecha de nacimiento no puede ser futura.' },
    ]);
  }
  if (parsed.medicalNotes && !canViewMedicalNotes(ctx)) {
    throw new ForbiddenError('No tienes permiso para registrar notas médicas.', {
      code: 'FORBIDDEN',
      details: { permission: 'members:view_medical' },
    });
  }

  try {
    const created = await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(members)
        .values({
          organizationId: ctx.organizationId,
          firstName: parsed.firstName,
          lastName: parsed.lastName,
          birthDate: parsed.birthDate,
          documentType: parsed.documentType,
          documentNumber: parsed.documentNumber,
          email: parsed.email,
          phone: parsed.phone,
          address: parsed.address,
          emergencyContactName: parsed.emergencyContactName,
          emergencyContactPhone: parsed.emergencyContactPhone,
          medicalNotes: parsed.medicalNotes,
          notes: parsed.notes,
          status: parsed.status,
          joinedAt: parsed.joinedAt ?? today,
        })
        .returning();
      if (!row) throw new Error('No se pudo crear el miembro.');

      await logAudit(
        ctx,
        'member.create',
        { type: 'member', id: row.id },
        { after: auditSnapshot(row) },
        tx,
      );
      return row;
    });
    return toMemberView(ctx, created, today);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('Ya existe un miembro con ese número de documento en el club.');
    }
    throw error;
  }
}

const EDITABLE_FIELDS = [
  'firstName',
  'lastName',
  'birthDate',
  'documentType',
  'documentNumber',
  'email',
  'phone',
  'address',
  'emergencyContactName',
  'emergencyContactPhone',
  'medicalNotes',
  'notes',
  'status',
  'joinedAt',
] as const;

/**
 * Update a member profile. Enforces age/category rules (a member with an
 * account cannot become a junior; a junior with linked guardians cannot become
 * an adult), medical-notes permission and writes an audit entry with the
 * changed fields.
 */
export async function updateMember(
  ctx: MemberActor,
  memberId: string,
  input: UpdateMemberInput,
): Promise<MemberView> {
  requireClubWide(ctx, 'members:manage');
  const parsed = updateMemberSchema.parse(input);
  if (!isUuid(memberId)) throw new NotFoundError('No se encontró el miembro solicitado.');
  const today = todayIn(ctx);

  try {
    const updated = await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(members)
        .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
        .limit(1)
        .for('update');
      if (!existing) throw new NotFoundError('No se encontró el miembro solicitado.');

      const changes: Partial<Record<(typeof EDITABLE_FIELDS)[number], unknown>> = {};
      for (const field of EDITABLE_FIELDS) {
        const value = parsed[field];
        if (value !== undefined) changes[field] = value;
      }

      if (
        'medicalNotes' in changes &&
        changes.medicalNotes !== existing.medicalNotes &&
        !canViewMedicalNotes(ctx)
      ) {
        throw new ForbiddenError('No tienes permiso para modificar notas médicas.', {
          code: 'FORBIDDEN',
          details: { permission: 'members:view_medical' },
        });
      }

      const nextBirthDate = (changes.birthDate as string | undefined) ?? existing.birthDate;
      if (nextBirthDate > today) {
        throw new ValidationError('La fecha de nacimiento no puede ser futura.', [
          { path: 'birthDate', message: 'La fecha de nacimiento no puede ser futura.' },
        ]);
      }
      const currentCategory = memberCategory(existing.birthDate, today);
      const nextCategory = memberCategory(nextBirthDate, today);
      if (currentCategory !== nextCategory) {
        if (nextCategory === 'junior' && existing.userId) {
          throw new ValidationError(
            'Un miembro menor de edad no puede tener una cuenta de acceso vinculada.',
            [{ path: 'birthDate', message: 'El miembro tiene una cuenta de acceso vinculada.' }],
          );
        }
        if (nextCategory === 'adult') {
          const [guardianLink] = await tx
            .select({ id: memberGuardians.id })
            .from(memberGuardians)
            .where(
              and(
                eq(memberGuardians.organizationId, ctx.organizationId),
                eq(memberGuardians.memberId, existing.id),
              ),
            )
            .limit(1);
          if (guardianLink) {
            throw new ValidationError(
              'Un miembro con acudientes vinculados no puede cambiarse a adulto; elimina primero los vínculos.',
              [{ path: 'birthDate', message: 'El miembro tiene acudientes vinculados.' }],
            );
          }
        }
      }

      const merged: Record<string, unknown> = { ...existing, ...changes };
      const changedFields = EDITABLE_FIELDS.filter(
        (field) =>
          field in changes && (existing as Record<string, unknown>)[field] !== merged[field],
      );
      if (changedFields.length === 0) return { row: existing, changed: false };

      const [row] = await tx
        .update(members)
        .set({ ...(changes as Partial<typeof members.$inferInsert>), updatedAt: new Date() })
        .where(and(eq(members.id, existing.id), eq(members.organizationId, ctx.organizationId)))
        .returning();
      if (!row) throw new NotFoundError('No se encontró el miembro solicitado.');

      await logAudit(
        ctx,
        'member.update',
        { type: 'member', id: row.id },
        {
          before: auditSnapshot(existing),
          after: auditSnapshot(row),
          changedFields,
        },
        tx,
      );
      return { row, changed: true };
    });
    void updated.changed;
    return toMemberView(ctx, updated.row, today);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('Ya existe un miembro con ese número de documento en el club.');
    }
    throw error;
  }
}

/** Archive a member by switching `status` to `inactive` (never deletes history). */
export async function archiveMember(ctx: MemberActor, memberId: string): Promise<MemberView> {
  requireClubWide(ctx, 'members:manage');
  if (!isUuid(memberId)) throw new NotFoundError('No se encontró el miembro solicitado.');
  const today = todayIn(ctx);

  const row = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError('No se encontró el miembro solicitado.');
    if (existing.status === 'inactive') return existing;

    const [updated] = await tx
      .update(members)
      .set({ status: 'inactive', updatedAt: new Date() })
      .where(and(eq(members.id, existing.id), eq(members.organizationId, ctx.organizationId)))
      .returning();
    if (!updated) throw new NotFoundError('No se encontró el miembro solicitado.');

    await logAudit(
      ctx,
      'member.archive',
      { type: 'member', id: updated.id },
      { before: { status: existing.status }, after: { status: updated.status } },
      tx,
    );
    return updated;
  });

  return toMemberView(ctx, row, today);
}

/** Serializable guardian link shown in the member detail screen. */
export interface GuardianView {
  id: string;
  memberId: string;
  guardianUserId: string | null;
  guardianName: string | null;
  guardianEmail: string | null;
  relationship: string;
  status: 'linked' | 'pending';
  createdAt: Date;
  updatedAt: Date;
}

/** List guardians linked (or pending invitation) for a member inside the actor's scope. */
export async function listGuardians(
  ctx: MemberActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<GuardianView[]> {
  await loadMemberForActor(ctx, memberId, executor);
  const rows = await executor
    .select({ link: memberGuardians, user: { id: users.id, name: users.name, email: users.email } })
    .from(memberGuardians)
    .leftJoin(users, and(eq(users.id, memberGuardians.guardianUserId)))
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.memberId, memberId),
      ),
    )
    .orderBy(asc(memberGuardians.createdAt));

  return rows.map(({ link, user }) => ({
    id: link.id,
    memberId: link.memberId,
    guardianUserId: link.guardianUserId,
    guardianName: user?.name ?? null,
    guardianEmail: user?.email ?? link.guardianEmail,
    relationship: link.relationship,
    status: link.guardianUserId ? 'linked' : 'pending',
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
  }));
}

/** Adult members with an account who can still be linked as guardian to `memberId`. */
export async function listGuardianCandidates(
  ctx: MemberActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<Array<{ memberId: string; userId: string; fullName: string; email: string }>> {
  await loadMemberForActor(ctx, memberId, executor);
  const clubWide = hasClubWideMemberScope(ctx);
  if (!clubWide) return [];
  const today = todayIn(ctx);

  const linked = await executor
    .select({ guardianUserId: memberGuardians.guardianUserId })
    .from(memberGuardians)
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.memberId, memberId),
      ),
    );
  const linkedIds = linked
    .map((row) => row.guardianUserId)
    .filter((id): id is string => typeof id === 'string');

  const rows = await executor
    .select({ member: members, user: { name: users.name, email: users.email } })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, ctx.organizationId),
        eq(members.status, 'active'),
        ne(members.id, memberId),
        lte(members.birthDate, adultCutoffDate(today)),
        sql`${members.userId} is not null`,
        linkedIds.length > 0 ? notInArray(members.userId, linkedIds) : undefined,
      ),
    )
    .orderBy(asc(members.lastName), asc(members.firstName));

  return rows.map(({ member, user }) => ({
    memberId: member.id,
    userId: member.userId!,
    fullName: fullNameOf(member),
    email: member.email ?? user.email,
  }));
}

async function userBelongsToOrganization(
  executor: DbExecutor,
  userId: string,
  organizationId: string,
): Promise<boolean> {
  const [role] = await executor
    .select({ id: roles.id })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .where(and(eq(userRoles.userId, userId), eq(userRoles.organizationId, organizationId)))
    .limit(1);
  if (role) return true;
  const [profile] = await executor
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.userId, userId), eq(members.organizationId, organizationId)))
    .limit(1);
  return Boolean(profile);
}

/** Juniors linked as guardian to `guardianUserId` (staff view of a member's family). */
export async function listGuardedJuniors(
  ctx: MemberActor,
  guardianUserId: string,
  executor: DbExecutor = getDb(),
): Promise<Array<{ member: MemberView; relationship: string }>> {
  if (!hasClubWideMemberScope(ctx)) return [];
  // Better Auth user ids are opaque strings (not UUIDs), so only emptiness is checked.
  if (!guardianUserId) return [];
  const rows = await executor
    .select({ member: members, relationship: memberGuardians.relationship })
    .from(memberGuardians)
    .innerJoin(
      members,
      and(
        eq(members.id, memberGuardians.memberId),
        eq(members.organizationId, memberGuardians.organizationId),
      ),
    )
    .where(
      and(
        eq(memberGuardians.organizationId, ctx.organizationId),
        eq(memberGuardians.guardianUserId, guardianUserId),
      ),
    )
    .orderBy(asc(members.lastName), asc(members.firstName));
  return rows.map((row) => ({
    member: toMemberView(ctx, row.member),
    relationship: row.relationship,
  }));
}

/**
 * Link a guardian to a junior member. Guardians must be adults: either an
 * existing adult member account in the same organization (`guardianUserId`)
 * or an email that will be invited and linked on acceptance.
 */
export async function linkGuardian(
  ctx: MemberActor,
  memberId: string,
  input: LinkGuardianInput,
): Promise<GuardianView> {
  requireClubWide(ctx, 'guardians:manage');
  const parsed = linkGuardianSchema.parse(input);
  if (!isUuid(memberId)) throw new NotFoundError('No se encontró el miembro solicitado.');
  const today = todayIn(ctx);

  try {
    return await getDb().transaction(async (tx) => {
      const [member] = await tx
        .select()
        .from(members)
        .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
        .limit(1)
        .for('update');
      if (!member) throw new NotFoundError('No se encontró el miembro solicitado.');
      if (memberCategory(member.birthDate, today) !== 'junior') {
        throw new ValidationError('Solo los miembros menores de edad pueden tener acudientes.', [
          { path: 'memberId', message: 'El miembro debe ser menor de edad.' },
        ]);
      }

      const guardianUserId: string | null = parsed.guardianUserId ?? null;
      let guardianEmail: string | null = parsed.guardianEmail ?? null;
      let linkedGuardianName: string | null = null;
      let linkedGuardianEmail: string | null = null;

      if (guardianUserId) {
        const [user] = await tx.select().from(users).where(eq(users.id, guardianUserId)).limit(1);
        if (!user) throw new NotFoundError('El acudiente seleccionado no existe.');
        linkedGuardianName = user.name;
        linkedGuardianEmail = user.email;
        if (!(await userBelongsToOrganization(tx, user.id, ctx.organizationId))) {
          throw new NotFoundError('El acudiente seleccionado no pertenece al club.');
        }
        const [profile] = await tx
          .select()
          .from(members)
          .where(and(eq(members.organizationId, ctx.organizationId), eq(members.userId, user.id)))
          .limit(1);
        if (profile && memberCategory(profile.birthDate, today) !== 'adult') {
          throw new ValidationError('Un miembro menor de edad no puede ser acudiente.', [
            { path: 'guardianUserId', message: 'El acudiente debe ser mayor de edad.' },
          ]);
        }

        const [existing] = await tx
          .select()
          .from(memberGuardians)
          .where(
            and(
              eq(memberGuardians.organizationId, ctx.organizationId),
              eq(memberGuardians.memberId, memberId),
              eq(memberGuardians.guardianUserId, user.id),
            ),
          )
          .limit(1);
        if (existing) throw new ConflictError('Este acudiente ya está vinculado al miembro.');

        // A pending email link for the same user would collide on acceptance.
        await tx
          .delete(memberGuardians)
          .where(
            and(
              eq(memberGuardians.organizationId, ctx.organizationId),
              eq(memberGuardians.memberId, memberId),
              eq(memberGuardians.guardianEmail, user.email.toLowerCase()),
            ),
          );
        guardianEmail = null;
      } else if (guardianEmail) {
        const [existingUser] = await tx
          .select()
          .from(users)
          .where(eq(users.email, guardianEmail))
          .limit(1);
        if (existingUser) {
          if (await userBelongsToOrganization(tx, existingUser.id, ctx.organizationId)) {
            const [profile] = await tx
              .select()
              .from(members)
              .where(
                and(
                  eq(members.organizationId, ctx.organizationId),
                  eq(members.userId, existingUser.id),
                ),
              )
              .limit(1);
            if (profile && memberCategory(profile.birthDate, today) !== 'adult') {
              throw new ValidationError('Un miembro menor de edad no puede ser acudiente.', [
                { path: 'guardianEmail', message: 'El acudiente debe ser mayor de edad.' },
              ]);
            }
            const [existingLink] = await tx
              .select()
              .from(memberGuardians)
              .where(
                and(
                  eq(memberGuardians.organizationId, ctx.organizationId),
                  eq(memberGuardians.memberId, memberId),
                  eq(memberGuardians.guardianUserId, existingUser.id),
                ),
              )
              .limit(1);
            if (existingLink) {
              throw new ConflictError('Este acudiente ya está vinculado al miembro.');
            }
            // Existing club user: link directly instead of creating a pending invite.
            const [row] = await tx
              .insert(memberGuardians)
              .values({
                organizationId: ctx.organizationId,
                memberId,
                guardianUserId: existingUser.id,
                guardianEmail: null,
                relationship: parsed.relationship,
              })
              .returning();
            if (!row) throw new Error('No se pudo vincular al acudiente.');
            await logAudit(
              ctx,
              'guardian.link',
              { type: 'member_guardian', id: row.id },
              {
                after: {
                  memberId,
                  guardianUserId: existingUser.id,
                  relationship: row.relationship,
                },
              },
              tx,
            );
            return {
              id: row.id,
              memberId: row.memberId,
              guardianUserId: row.guardianUserId,
              guardianName: existingUser.name,
              guardianEmail: existingUser.email,
              relationship: row.relationship,
              status: 'linked' as const,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
            };
          }
          throw new ConflictError(
            'Ya existe una cuenta con este correo electrónico; pídele que inicie sesión o usa otro correo.',
          );
        }

        const [pending] = await tx
          .select()
          .from(memberGuardians)
          .where(
            and(
              eq(memberGuardians.organizationId, ctx.organizationId),
              eq(memberGuardians.memberId, memberId),
              eq(memberGuardians.guardianEmail, guardianEmail),
            ),
          )
          .limit(1);
        if (pending) {
          throw new ConflictError('Este acudiente ya está vinculado o invitado para el miembro.');
        }
      } else {
        throw new ValidationError('Selecciona un acudiente o ingresa su correo electrónico.', [
          { path: 'guardianUserId', message: 'Selecciona un acudiente o ingresa su correo.' },
        ]);
      }

      const [row] = await tx
        .insert(memberGuardians)
        .values({
          organizationId: ctx.organizationId,
          memberId,
          guardianUserId,
          guardianEmail,
          relationship: parsed.relationship,
        })
        .returning();
      if (!row) throw new Error('No se pudo vincular al acudiente.');

      await logAudit(
        ctx,
        'guardian.link',
        { type: 'member_guardian', id: row.id },
        {
          after: {
            memberId,
            guardianUserId: row.guardianUserId,
            guardianEmail: row.guardianEmail,
            relationship: row.relationship,
          },
        },
        tx,
      );

      return {
        id: row.id,
        memberId: row.memberId,
        guardianUserId: row.guardianUserId,
        guardianName: linkedGuardianName,
        guardianEmail: linkedGuardianEmail ?? row.guardianEmail,
        relationship: row.relationship,
        status: row.guardianUserId ? ('linked' as const) : ('pending' as const),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('Este acudiente ya está vinculado al miembro.');
    }
    throw error;
  }
}

/** Remove a guardian link (or pending guardian invitation link) from a junior. */
export async function unlinkGuardian(
  ctx: MemberActor,
  memberId: string,
  guardianId: string,
): Promise<void> {
  requireClubWide(ctx, 'guardians:manage');
  if (!isUuid(memberId) || !isUuid(guardianId)) {
    throw new NotFoundError('No se encontró el vínculo del acudiente.');
  }

  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(memberGuardians)
      .where(
        and(
          eq(memberGuardians.id, guardianId),
          eq(memberGuardians.memberId, memberId),
          eq(memberGuardians.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);
    if (!existing) throw new NotFoundError('No se encontró el vínculo del acudiente.');

    await tx
      .delete(memberGuardians)
      .where(
        and(
          eq(memberGuardians.id, guardianId),
          eq(memberGuardians.memberId, memberId),
          eq(memberGuardians.organizationId, ctx.organizationId),
        ),
      );

    await logAudit(
      ctx,
      'guardian.unlink',
      { type: 'member_guardian', id: existing.id },
      {
        before: {
          memberId: existing.memberId,
          guardianUserId: existing.guardianUserId,
          guardianEmail: existing.guardianEmail,
          relationship: existing.relationship,
        },
      },
      tx,
    );
  });
}
