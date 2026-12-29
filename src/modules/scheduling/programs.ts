import { and, asc, count, desc, eq, exists, gt, ilike, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  attendanceRecords,
  enrollments,
  facilities,
  members,
  programSessions,
  programs,
  roles,
  userRoles,
  users,
  waitlistEntries,
} from '@/db/schema';
import { getDb, type DbExecutor, type Transaction } from '@/lib/db';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { forbidden, isClubWide, requireSchedulingStaff, type SchedulingActor } from './access';
import { buildSessionOccurrences, weekdayOfDate } from './recurrence';
import {
  deleteBlocksForSources,
  hasResourceConflict,
  insertResourceBlock,
} from './resource-blocks';
import {
  createProgramSchema,
  listProgramsQuerySchema,
  updateProgramSchema,
  type CreateProgramInput,
  type ListStatus,
  type ProgramKind,
  type UpdateProgramInput,
} from './validation';

export type Program = typeof programs.$inferSelect;
export type ProgramSession = typeof programSessions.$inferSelect;
export type Enrollment = typeof enrollments.$inferSelect;
export type WaitlistEntry = typeof waitlistEntries.$inferSelect;

const PROGRAM_NOT_FOUND = 'No se encontró el programa solicitado.';

export interface ProgramListItem extends Program {
  facilityName: string | null;
  coachName: string | null;
}

export interface ProgramPage {
  items: ProgramListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SessionGenerationResult {
  created: number;
  skipped: number;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export async function findProgram(
  executor: DbExecutor,
  organizationId: string,
  programId: string,
): Promise<Program | null> {
  if (!isUuid(programId)) return null;
  const [row] = await executor
    .select()
    .from(programs)
    .where(and(eq(programs.id, programId), eq(programs.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

export async function isCoachOfProgram(
  executor: DbExecutor,
  ctx: SchedulingActor,
  program: Program,
): Promise<boolean> {
  if (program.coachUserId && program.coachUserId === ctx.user.id) return true;
  const [row] = await executor
    .select({ id: programSessions.id })
    .from(programSessions)
    .where(
      and(
        eq(programSessions.organizationId, ctx.organizationId),
        eq(programSessions.programId, program.id),
        eq(programSessions.coachUserId, ctx.user.id ?? ''),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function hydratePrograms(
  executor: DbExecutor,
  organizationId: string,
  rows: Program[],
): Promise<ProgramListItem[]> {
  if (rows.length === 0) return [];
  const facilityIds = [
    ...new Set(rows.map((r) => r.facilityId).filter((id): id is string => Boolean(id))),
  ];
  const coachIds = [
    ...new Set(rows.map((r) => r.coachUserId).filter((id): id is string => Boolean(id))),
  ];
  const facilityRows = facilityIds.length
    ? await executor
        .select({ id: facilities.id, name: facilities.name })
        .from(facilities)
        .where(
          and(eq(facilities.organizationId, organizationId), inArray(facilities.id, facilityIds)),
        )
    : [];
  const coachRows = coachIds.length
    ? await executor
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, coachIds))
    : [];
  const facilityName = new Map(facilityRows.map((f) => [f.id, f.name]));
  const coachName = new Map(coachRows.map((c) => [c.id, c.name]));
  return rows.map((row) => ({
    ...row,
    facilityName: row.facilityId ? (facilityName.get(row.facilityId) ?? null) : null,
    coachName: row.coachUserId ? (coachName.get(row.coachUserId) ?? null) : null,
  }));
}

/**
 * Staff/coach program list. Club-wide staff with `classes:view` see every
 * program; coaches see only programs they coach (as lead or session coach).
 * Members use the catalog (`listCatalogPrograms`).
 */
export async function listPrograms(
  ctx: SchedulingActor,
  query: Record<string, unknown> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<ProgramPage> {
  if (!ctx.permissions.includes('classes:view')) throw forbidden('classes:view');
  const clubWide = isClubWide(ctx);
  const isCoach = ctx.roles.includes('coach') || ctx.permissions.includes('classes:manage_own');
  if (!clubWide && !isCoach) throw forbidden('classes:view');

  const parsed = parseInput(listProgramsQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const status: ListStatus = clubWide ? (parsed.status ?? 'all') : 'active';

  const conditions = [eq(programs.organizationId, ctx.organizationId)];
  if (status === 'active') conditions.push(eq(programs.active, true));
  if (status === 'archived') conditions.push(eq(programs.active, false));
  if (parsed.kind) conditions.push(eq(programs.kind, parsed.kind));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    conditions.push(or(ilike(programs.name, term), ilike(programs.description, term))!);
  }
  if (!clubWide) {
    const coached = exists(
      executor
        .select({ one: sql`1` })
        .from(programSessions)
        .where(
          and(
            eq(programSessions.organizationId, ctx.organizationId),
            eq(programSessions.programId, programs.id),
            eq(programSessions.coachUserId, ctx.user.id ?? ''),
          ),
        ),
    );
    conditions.push(or(eq(programs.coachUserId, ctx.user.id ?? ''), coached)!);
  }
  const where = and(...conditions);

  const [totalRow] = await executor.select({ value: count() }).from(programs).where(where);
  const rows = await executor
    .select()
    .from(programs)
    .where(where)
    .orderBy(desc(programs.active), asc(programs.startDate), asc(programs.name))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: await hydratePrograms(executor, ctx.organizationId, rows),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

export interface CatalogProgram extends ProgramListItem {
  enrolledCount: number;
  isFull: boolean;
  spotsLeft: number | null;
}

export interface CatalogProgramQuery {
  q?: string;
  kind?: ProgramKind;
}

export async function listCatalogPrograms(
  ctx: SchedulingActor,
  query: CatalogProgramQuery = {},
  executor: DbExecutor = getDb(),
): Promise<CatalogProgram[]> {
  if (!ctx.permissions.includes('classes:view')) throw forbidden('classes:view');
  const kinds: ProgramKind[] = ['group_class', 'clinic', 'camp', 'event'];
  const conditions = [
    eq(programs.organizationId, ctx.organizationId),
    eq(programs.active, true),
    inArray(programs.kind, kinds),
  ];
  if (query.kind && kinds.includes(query.kind)) conditions.push(eq(programs.kind, query.kind));
  if (query.q && query.q.trim()) {
    const term = `%${escapeLike(query.q.trim())}%`;
    conditions.push(or(ilike(programs.name, term), ilike(programs.description, term))!);
  }
  const rows = await executor
    .select()
    .from(programs)
    .where(and(...conditions))
    .orderBy(asc(programs.startDate), asc(programs.name));

  const hydrated = await hydratePrograms(executor, ctx.organizationId, rows);
  const counts = new Map<string, number>();
  if (rows.length > 0) {
    const countRows = await executor
      .select({ programId: enrollments.programId, value: count() })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.organizationId, ctx.organizationId),
          eq(enrollments.status, 'active'),
          inArray(
            enrollments.programId,
            rows.map((row) => row.id),
          ),
        ),
      )
      .groupBy(enrollments.programId);
    for (const row of countRows) counts.set(row.programId, Number(row.value));
  }

  return hydrated.map((program) => {
    const enrolledCount = counts.get(program.id) ?? 0;
    const spotsLeft =
      program.capacity === null ? null : Math.max(0, program.capacity - enrolledCount);
    return {
      ...program,
      enrolledCount,
      spotsLeft,
      isFull: spotsLeft !== null && spotsLeft <= 0,
    };
  });
}

/** Active private-lesson templates available for booking (any role with bookings:view). */
export async function listPrivateLessonPrograms(
  ctx: SchedulingActor,
  executor: DbExecutor = getDb(),
): Promise<ProgramListItem[]> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  const rows = await executor
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.organizationId, ctx.organizationId),
        eq(programs.active, true),
        eq(programs.kind, 'private_lesson'),
      ),
    )
    .orderBy(asc(programs.name));
  return hydratePrograms(executor, ctx.organizationId, rows);
}

/** Load a program for staff/coach with facility and coach names. */
export async function getProgram(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<ProgramListItem> {
  if (!ctx.permissions.includes('classes:view')) throw forbidden('classes:view');
  if (!isUuid(programId)) throw new NotFoundError(PROGRAM_NOT_FOUND);
  const program = await findProgram(executor, ctx.organizationId, programId);
  if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
  if (!isClubWide(ctx)) {
    const allowed = ctx.roles.includes('coach') || ctx.permissions.includes('classes:manage_own');
    if (!allowed || !(await isCoachOfProgram(executor, ctx, program))) {
      throw new NotFoundError(PROGRAM_NOT_FOUND);
    }
  }
  const [hydrated] = await hydratePrograms(executor, ctx.organizationId, [program]);
  return hydrated!;
}

export async function assertCoachEligible(
  executor: DbExecutor,
  organizationId: string,
  coachUserId: string | null,
): Promise<void> {
  if (!coachUserId) return;
  const [row] = await executor
    .select({ id: userRoles.userId })
    .from(userRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, userRoles.roleId), eq(roles.organizationId, userRoles.organizationId)),
    )
    .where(
      and(
        eq(userRoles.organizationId, organizationId),
        eq(userRoles.userId, coachUserId),
        eq(roles.key, 'coach'),
      ),
    )
    .limit(1);
  if (!row) {
    throw new ValidationError(
      'El entrenador seleccionado no tiene el rol de entrenador en el club.',
      [{ path: 'coachUserId', message: 'Selecciona un entrenador válido.' }],
    );
  }
}

async function assertFacilityEligible(
  executor: DbExecutor,
  organizationId: string,
  facilityId: string | null,
): Promise<void> {
  if (!facilityId) return;
  const [row] = await executor
    .select({ id: facilities.id, active: facilities.active })
    .from(facilities)
    .where(and(eq(facilities.id, facilityId), eq(facilities.organizationId, organizationId)))
    .limit(1);
  if (!row) {
    throw new ValidationError('La instalación seleccionada no existe.', [
      { path: 'facilityId', message: 'La instalación seleccionada no existe.' },
    ]);
  }
}

const SCHEDULE_FIELDS = [
  'kind',
  'startDate',
  'endDate',
  'recurrenceWeekday',
  'startTime',
  'endTime',
  'facilityId',
  'coachUserId',
] as const;

/**
 * Materialize sessions for a program and their facility/coach occupancy blocks.
 * Occurrences that conflict with existing occupancy are skipped (and counted)
 * so a single conflicted date does not discard the rest of the schedule.
 * `fromInstant` limits generation to future occurrences (used on regeneration).
 */
export async function generateSessionsForProgram(
  tx: Transaction,
  ctx: SchedulingActor,
  program: Program,
  options: { fromInstant?: Date } = {},
): Promise<SessionGenerationResult> {
  const occurrences = buildSessionOccurrences({
    kind: program.kind,
    startDate: program.startDate,
    endDate: program.endDate,
    recurrenceWeekday: program.recurrenceWeekday,
    startTime: program.startTime,
    endTime: program.endTime,
    timeZone: ctx.settings.timezone,
  });
  const fromMs = options.fromInstant ? options.fromInstant.getTime() : null;
  let created = 0;
  let skipped = 0;

  for (const occurrence of occurrences) {
    if (fromMs !== null && occurrence.startsAt.getTime() < fromMs) continue;
    const [existing] = await tx
      .select({ id: programSessions.id })
      .from(programSessions)
      .where(
        and(
          eq(programSessions.organizationId, ctx.organizationId),
          eq(programSessions.programId, program.id),
          eq(programSessions.startsAt, occurrence.startsAt),
        ),
      )
      .limit(1);
    if (existing) continue;

    const resources = [
      ...(program.facilityId
        ? [{ resourceType: 'facility' as const, resourceId: program.facilityId }]
        : []),
      ...(program.coachUserId
        ? [{ resourceType: 'coach' as const, resourceId: program.coachUserId }]
        : []),
    ];
    if (
      resources.length > 0 &&
      (await hasResourceConflict(tx, {
        organizationId: ctx.organizationId,
        resources,
        startsAt: occurrence.startsAt,
        endsAt: occurrence.endsAt,
      }))
    ) {
      skipped += 1;
      continue;
    }

    const [session] = await tx
      .insert(programSessions)
      .values({
        organizationId: ctx.organizationId,
        programId: program.id,
        startsAt: occurrence.startsAt,
        endsAt: occurrence.endsAt,
        facilityId: program.facilityId,
        coachUserId: program.coachUserId,
        capacity: program.capacity,
        status: 'scheduled',
      })
      .returning();
    if (!session) throw new Error('No se pudo crear la sesión.');
    for (const resource of resources) {
      await insertResourceBlock(tx, {
        organizationId: ctx.organizationId,
        ...resource,
        startsAt: occurrence.startsAt,
        endsAt: occurrence.endsAt,
        sourceType: 'program_session',
        sourceId: session.id,
      });
    }
    created += 1;
  }
  return { created, skipped };
}

/**
 * Rebuild future scheduled sessions of a program after its schedule changed.
 * Future sessions (and their occupancy blocks) are replaced; active enrollments
 * get fresh member blocks for the new sessions where they do not conflict.
 */
export async function regenerateFutureSessions(
  tx: Transaction,
  ctx: SchedulingActor,
  program: Program,
): Promise<SessionGenerationResult> {
  const now = new Date();
  const future = await tx
    .select({ id: programSessions.id })
    .from(programSessions)
    .where(
      and(
        eq(programSessions.organizationId, ctx.organizationId),
        eq(programSessions.programId, program.id),
        eq(programSessions.status, 'scheduled'),
        gt(programSessions.startsAt, now),
      ),
    );
  const futureIds = future.map((row) => row.id);
  if (futureIds.length > 0) {
    await deleteBlocksForSources(tx, ctx.organizationId, 'program_session', futureIds);
    await tx
      .delete(programSessions)
      .where(
        and(
          eq(programSessions.organizationId, ctx.organizationId),
          inArray(programSessions.id, futureIds),
        ),
      );
  }
  const result = await generateSessionsForProgram(tx, ctx, program, { fromInstant: now });

  if (result.created > 0) {
    const activeEnrollments = await tx
      .select({ memberId: enrollments.memberId })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.organizationId, ctx.organizationId),
          eq(enrollments.programId, program.id),
          eq(enrollments.status, 'active'),
        ),
      );
    if (activeEnrollments.length > 0) {
      const newSessions = await tx
        .select()
        .from(programSessions)
        .where(
          and(
            eq(programSessions.organizationId, ctx.organizationId),
            eq(programSessions.programId, program.id),
            eq(programSessions.status, 'scheduled'),
            gt(programSessions.endsAt, now),
          ),
        );
      for (const enrollment of activeEnrollments) {
        for (const session of newSessions) {
          const conflict = await hasResourceConflict(tx, {
            organizationId: ctx.organizationId,
            resources: [{ resourceType: 'member', resourceId: enrollment.memberId }],
            startsAt: session.startsAt,
            endsAt: session.endsAt,
          });
          if (conflict) continue;
          await insertResourceBlock(tx, {
            organizationId: ctx.organizationId,
            resourceType: 'member',
            resourceId: enrollment.memberId,
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            sourceType: 'program_session',
            sourceId: session.id,
          });
        }
      }
    }
  }
  return result;
}

export async function createProgram(
  ctx: SchedulingActor,
  input: CreateProgramInput,
): Promise<Program> {
  requireSchedulingStaff(ctx, 'classes:manage');
  const parsed = parseInput(createProgramSchema, input);
  return getDb().transaction(async (tx) => {
    await assertCoachEligible(tx, ctx.organizationId, parsed.coachUserId);
    await assertFacilityEligible(tx, ctx.organizationId, parsed.facilityId);
    const recurrenceWeekday =
      parsed.kind === 'group_class'
        ? (parsed.recurrenceWeekday ?? weekdayOfDate(parsed.startDate))
        : parsed.recurrenceWeekday;
    const [row] = await tx
      .insert(programs)
      .values({
        organizationId: ctx.organizationId,
        kind: parsed.kind,
        sportKey: parsed.sportKey,
        name: parsed.name,
        description: parsed.description,
        coachUserId: parsed.coachUserId,
        facilityId: parsed.facilityId,
        capacity: parsed.capacity,
        priceCents: parsed.priceCents,
        billingCadence: parsed.billingCadence,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        recurrenceWeekday,
        startTime: parsed.startTime,
        endTime: parsed.endTime,
        bookingHorizonDays: parsed.bookingHorizonDays,
        cancellationWindowHours: parsed.cancellationWindowHours,
        waitlistEnabled: parsed.waitlistEnabled,
        waitlistOfferExpiryHours: parsed.waitlistOfferExpiryHours,
        active: parsed.active,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear el programa.');
    const generation = await generateSessionsForProgram(tx, ctx, row);
    await logAudit(
      ctx,
      'program.create',
      { type: 'program', id: row.id },
      { after: row, sessionsCreated: generation.created, sessionsSkipped: generation.skipped },
      tx,
    );
    return row;
  });
}

const PROGRAM_EDITABLE = [
  'kind',
  'name',
  'description',
  'coachUserId',
  'facilityId',
  'capacity',
  'priceCents',
  'billingCadence',
  'startDate',
  'endDate',
  'recurrenceWeekday',
  'startTime',
  'endTime',
  'bookingHorizonDays',
  'cancellationWindowHours',
  'waitlistEnabled',
  'waitlistOfferExpiryHours',
  'active',
] as const;

export async function updateProgram(
  ctx: SchedulingActor,
  programId: string,
  input: UpdateProgramInput,
): Promise<Program> {
  requireSchedulingStaff(ctx, 'classes:manage');
  const parsed = parseInput(updateProgramSchema, input);
  if (!isUuid(programId)) throw new NotFoundError(PROGRAM_NOT_FOUND);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(programs)
      .where(and(eq(programs.id, programId), eq(programs.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError(PROGRAM_NOT_FOUND);

    if (parsed.coachUserId !== undefined && parsed.coachUserId !== existing.coachUserId) {
      await assertCoachEligible(tx, ctx.organizationId, parsed.coachUserId);
    }
    if (parsed.facilityId !== undefined && parsed.facilityId !== existing.facilityId) {
      await assertFacilityEligible(tx, ctx.organizationId, parsed.facilityId);
    }

    const changes: Partial<typeof programs.$inferInsert> = {};
    const changedFields: string[] = [];
    for (const field of PROGRAM_EDITABLE) {
      const value = parsed[field];
      if (value === undefined) continue;
      if ((existing as Record<string, unknown>)[field] !== value) changedFields.push(field);
      (changes as Record<string, unknown>)[field] = value;
    }
    const next = { ...existing, ...changes } as Program;
    if (next.endDate && next.endDate < next.startDate) {
      throw new ValidationError('La fecha de fin no puede ser anterior a la fecha de inicio.', [
        { path: 'endDate', message: 'La fecha de fin no puede ser anterior a la fecha de inicio.' },
      ]);
    }
    if (next.startTime && next.endTime && next.endTime <= next.startTime) {
      throw new ValidationError('La hora de fin debe ser posterior a la hora de inicio.', [
        { path: 'endTime', message: 'La hora de fin debe ser posterior a la hora de inicio.' },
      ]);
    }
    if (changedFields.length === 0) return existing;

    if (next.kind === 'group_class' && next.recurrenceWeekday === null) {
      changes.recurrenceWeekday = weekdayOfDate(next.startDate);
      next.recurrenceWeekday = changes.recurrenceWeekday as number;
    }

    const [row] = await tx
      .update(programs)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(eq(programs.id, existing.id), eq(programs.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError(PROGRAM_NOT_FOUND);

    let generation: SessionGenerationResult | null = null;
    const scheduleChanged = SCHEDULE_FIELDS.some((field) => changedFields.includes(field));
    if (scheduleChanged) {
      generation = await regenerateFutureSessions(tx, ctx, row);
    } else if (changes.capacity !== undefined) {
      const now = new Date();
      await tx
        .update(programSessions)
        .set({ capacity: row.capacity, updatedAt: now })
        .where(
          and(
            eq(programSessions.organizationId, ctx.organizationId),
            eq(programSessions.programId, row.id),
            eq(programSessions.status, 'scheduled'),
            gt(programSessions.startsAt, now),
          ),
        );
    }

    await logAudit(
      ctx,
      'program.update',
      { type: 'program', id: row.id },
      {
        before: existing,
        after: row,
        changedFields,
        ...(generation
          ? { sessionsCreated: generation.created, sessionsSkipped: generation.skipped }
          : {}),
      },
      tx,
    );
    return row;
  });
}

export async function setProgramActive(
  ctx: SchedulingActor,
  programId: string,
  active: boolean,
): Promise<Program> {
  return updateProgram(ctx, programId, { active });
}

export interface SessionView {
  id: string;
  programId: string;
  startsAt: Date;
  endsAt: Date;
  facilityId: string | null;
  facilityName: string | null;
  coachUserId: string | null;
  coachName: string | null;
  capacity: number | null;
  status: 'scheduled' | 'cancelled' | 'completed';
  enrolledCount: number;
}

export interface RosterMember {
  memberId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  birthDate: string;
}

export interface ProgramDetail {
  program: ProgramListItem;
  sessions: Array<SessionView & { attendance: Record<string, 'present' | 'absent' | 'late'> }>;
  activeEnrollments: Array<{
    enrollment: Enrollment;
    member: RosterMember;
  }>;
  waitlist: Array<{
    entry: WaitlistEntry;
    member: RosterMember;
  }>;
  enrolledCount: number;
}

/** Sessions for a program (access enforced through `getProgram`). */
export async function listProgramSessions(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<SessionView[]> {
  const program = await getProgram(ctx, programId, executor);
  const coachUser = alias(users, 'session_coach');
  const rows = await executor
    .select({
      session: programSessions,
      facilityName: facilities.name,
      coachName: coachUser.name,
    })
    .from(programSessions)
    .leftJoin(
      facilities,
      and(
        eq(facilities.id, programSessions.facilityId),
        eq(facilities.organizationId, programSessions.organizationId),
      ),
    )
    .leftJoin(coachUser, eq(coachUser.id, programSessions.coachUserId))
    .where(
      and(
        eq(programSessions.organizationId, ctx.organizationId),
        eq(programSessions.programId, program.id),
      ),
    )
    .orderBy(asc(programSessions.startsAt));
  const activeCount = await executor
    .select({ value: count() })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.organizationId, ctx.organizationId),
        eq(enrollments.programId, program.id),
        eq(enrollments.status, 'active'),
      ),
    );
  const enrolledCount = Number(activeCount[0]?.value ?? 0);
  return rows.map((row) => ({
    id: row.session.id,
    programId: row.session.programId,
    startsAt: row.session.startsAt,
    endsAt: row.session.endsAt,
    facilityId: row.session.facilityId,
    facilityName: row.facilityName ?? null,
    coachUserId: row.session.coachUserId,
    coachName: row.coachName ?? null,
    capacity: row.session.capacity,
    status: row.session.status,
    enrolledCount,
  }));
}

/** Program detail with sessions, active roster, waitlist and attendance. */
export async function getProgramDetail(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<ProgramDetail> {
  const program = await getProgram(ctx, programId, executor);
  const sessions = await listProgramSessions(ctx, programId, executor);

  const rosterRows = await executor
    .select({ enrollment: enrollments, member: members })
    .from(enrollments)
    .innerJoin(
      members,
      and(
        eq(members.id, enrollments.memberId),
        eq(members.organizationId, enrollments.organizationId),
      ),
    )
    .where(
      and(
        eq(enrollments.organizationId, ctx.organizationId),
        eq(enrollments.programId, programId),
        eq(enrollments.status, 'active'),
      ),
    )
    .orderBy(asc(enrollments.createdAt), asc(enrollments.id));

  const waitlistRows = await executor
    .select({ entry: waitlistEntries, member: members })
    .from(waitlistEntries)
    .innerJoin(
      members,
      and(
        eq(members.id, waitlistEntries.memberId),
        eq(members.organizationId, waitlistEntries.organizationId),
      ),
    )
    .where(
      and(
        eq(waitlistEntries.organizationId, ctx.organizationId),
        eq(waitlistEntries.programId, programId),
        inArray(waitlistEntries.status, ['waiting', 'offered']),
      ),
    )
    .orderBy(asc(waitlistEntries.position), asc(waitlistEntries.createdAt));

  const attendanceRows = sessions.length
    ? await executor
        .select()
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.organizationId, ctx.organizationId),
            inArray(
              attendanceRecords.programSessionId,
              sessions.map((s) => s.id),
            ),
          ),
        )
    : [];
  const attendanceBySession = new Map<string, Record<string, 'present' | 'absent' | 'late'>>();
  for (const record of attendanceRows) {
    const current = attendanceBySession.get(record.programSessionId) ?? {};
    current[record.memberId] = record.status;
    attendanceBySession.set(record.programSessionId, current);
  }

  const toRoster = (member: typeof members.$inferSelect): RosterMember => ({
    memberId: member.id,
    fullName: `${member.firstName} ${member.lastName}`.trim(),
    email: member.email,
    phone: member.phone,
    birthDate: member.birthDate,
  });

  return {
    program,
    sessions: sessions.map((session) => ({
      ...session,
      attendance: attendanceBySession.get(session.id) ?? {},
    })),
    activeEnrollments: rosterRows.map((row) => ({
      enrollment: row.enrollment,
      member: toRoster(row.member),
    })),
    waitlist: waitlistRows.map((row) => ({ entry: row.entry, member: toRoster(row.member) })),
    enrolledCount: rosterRows.length,
  };
}
