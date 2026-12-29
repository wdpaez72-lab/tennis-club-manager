import { and, asc, count, eq, exists, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  bookings,
  enrollments,
  facilities,
  members,
  programSessions,
  programs,
  staffBlocks,
  users,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { forbidden, isClubWide, type SchedulingActor } from './access';
import {
  getMemberProgramParticipation,
  listWaitlistOffersForScope,
  type WaitlistOfferView,
} from './enrollments';
import type { CatalogProgram, Enrollment, SessionView, WaitlistEntry } from './programs';
import { calendarQuerySchema } from './validation';

export type CalendarEventType = 'session' | 'booking' | 'staff_block';

export interface CalendarEvent {
  id: string;
  type: CalendarEventType;
  title: string;
  kind: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  facilityId: string | null;
  facilityName: string | null;
  coachUserId: string | null;
  coachName: string | null;
  programId: string | null;
  memberId: string | null;
  memberName: string | null;
  reason: string | null;
}

const PROGRAM_NOT_FOUND = 'No se encontró el programa solicitado.';

/**
 * Timezone-aware calendar events (program sessions, bookings and staff blocks)
 * in the inclusive calendar-day range `[from, to]` (organization timezone).
 * Club-wide staff see everything; coaches see their own sessions/lessons plus
 * blocks on their resource; members only see bookings and enrolled sessions
 * for themselves and linked juniors.
 */
export async function getCalendar(
  ctx: SchedulingActor,
  query: Record<string, unknown> = {},
  executor: DbExecutor = getDb(),
): Promise<{ from: string; to: string; events: CalendarEvent[] }> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  const parsed = parseInput(calendarQuerySchema, query);
  const tz = ctx.settings.timezone;
  const today = getDateKeyInTimeZone(new Date(), tz);
  const from = parsed.from ?? today;
  const to = parsed.to ?? addDaysToDateOnly(from, 6);
  if (to < from) {
    throw new ValidationError('La fecha final no puede ser anterior a la inicial.', [
      { path: 'to', message: 'La fecha final no puede ser anterior a la inicial.' },
    ]);
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > 62) {
    throw new ValidationError('El rango del calendario no puede superar 62 días.', [
      { path: 'to', message: 'El rango del calendario no puede superar 62 días.' },
    ]);
  }
  const rangeStart = zonedDateTimeToUtc(from, '00:00', tz);
  const rangeEnd = zonedDateTimeToUtc(addDaysToDateOnly(to, 1), '00:00', tz);

  const clubWide = isClubWide(ctx);
  const isCoachRole = ctx.roles.includes('coach') || ctx.permissions.includes('classes:manage_own');
  const scope = clubWide ? [] : await resolveOwnScopeMemberIds(ctx, executor);
  const enrolledProgramIds = new Set<string>();
  if (!clubWide && scope.length > 0) {
    const rows = await executor
      .select({ programId: enrollments.programId })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.organizationId, ctx.organizationId),
          eq(enrollments.status, 'active'),
          inArray(enrollments.memberId, scope),
        ),
      );
    for (const row of rows) enrolledProgramIds.add(row.programId);
  }

  const events: CalendarEvent[] = [];

  // --- Sessions ----------------------------------------------------------
  if (!parsed.kind || parsed.kind === 'session') {
    const coachUser = alias(users, 'session_calendar_coach');
    const sessionConditions = [
      eq(programSessions.organizationId, ctx.organizationId),
      inArray(programSessions.status, ['scheduled', 'completed']),
      sql`${programSessions.startsAt} < ${rangeEnd} and ${programSessions.endsAt} > ${rangeStart}`,
    ];
    if (parsed.programId) sessionConditions.push(eq(programSessions.programId, parsed.programId));
    if (parsed.facilityId)
      sessionConditions.push(eq(programSessions.facilityId, parsed.facilityId));
    if (parsed.coachUserId)
      sessionConditions.push(eq(programSessions.coachUserId, parsed.coachUserId));
    if (parsed.memberId) {
      // Sessions only appear for a member filter when that member is enrolled.
      sessionConditions.push(
        exists(
          executor
            .select({ one: sql`1` })
            .from(enrollments)
            .where(
              and(
                eq(enrollments.organizationId, ctx.organizationId),
                eq(enrollments.programId, programSessions.programId),
                eq(enrollments.memberId, parsed.memberId),
                eq(enrollments.status, 'active'),
              ),
            ),
        ),
      );
    }
    const sessionRows = await executor
      .select({
        session: programSessions,
        programName: programs.name,
        programKind: programs.kind,
        facilityName: facilities.name,
        coachName: coachUser.name,
      })
      .from(programSessions)
      .innerJoin(
        programs,
        and(
          eq(programs.id, programSessions.programId),
          eq(programs.organizationId, programSessions.organizationId),
        ),
      )
      .leftJoin(
        facilities,
        and(
          eq(facilities.id, programSessions.facilityId),
          eq(facilities.organizationId, programSessions.organizationId),
        ),
      )
      .leftJoin(coachUser, eq(coachUser.id, programSessions.coachUserId))
      .where(and(...sessionConditions))
      .orderBy(asc(programSessions.startsAt));
    for (const row of sessionRows) {
      if (!clubWide) {
        const coachOwns =
          isCoachRole && ctx.user.id !== null && row.session.coachUserId === ctx.user.id;
        const enrolled =
          enrolledProgramIds.has(row.session.programId) && (scope.length > 0 || coachOwns);
        if (!coachOwns && !enrolled) continue;
      }
      events.push({
        id: row.session.id,
        type: 'session',
        title: row.programName,
        kind: row.programKind,
        status: row.session.status,
        startsAt: row.session.startsAt,
        endsAt: row.session.endsAt,
        facilityId: row.session.facilityId,
        facilityName: row.facilityName ?? null,
        coachUserId: row.session.coachUserId,
        coachName: row.coachName ?? null,
        programId: row.session.programId,
        memberId: null,
        memberName: null,
        reason: null,
      });
    }
  }

  // --- Bookings ----------------------------------------------------------
  if (!parsed.kind || parsed.kind === 'booking') {
    const bookingConditions = [
      eq(bookings.organizationId, ctx.organizationId),
      eq(bookings.status, 'scheduled'),
      sql`${bookings.startsAt} < ${rangeEnd} and ${bookings.endsAt} > ${rangeStart}`,
    ];
    if (parsed.programId) bookingConditions.push(eq(bookings.programId, parsed.programId));
    if (parsed.facilityId) bookingConditions.push(eq(bookings.facilityId, parsed.facilityId));
    if (parsed.coachUserId) bookingConditions.push(eq(bookings.coachUserId, parsed.coachUserId));
    if (parsed.memberId) bookingConditions.push(eq(bookings.memberId, parsed.memberId));
    const bookingRows = await executor
      .select({
        booking: bookings,
        facilityName: facilities.name,
        firstName: members.firstName,
        lastName: members.lastName,
        coachName: users.name,
      })
      .from(bookings)
      .innerJoin(
        facilities,
        and(
          eq(facilities.id, bookings.facilityId),
          eq(facilities.organizationId, bookings.organizationId),
        ),
      )
      .innerJoin(
        members,
        and(eq(members.id, bookings.memberId), eq(members.organizationId, bookings.organizationId)),
      )
      .leftJoin(users, eq(users.id, bookings.coachUserId))
      .where(and(...bookingConditions))
      .orderBy(asc(bookings.startsAt));
    for (const row of bookingRows) {
      if (!clubWide) {
        const coachOwns =
          isCoachRole && ctx.user.id !== null && row.booking.coachUserId === ctx.user.id;
        const inScope = scope.includes(row.booking.memberId);
        if (!coachOwns && !inScope) continue;
      }
      const memberName = `${row.firstName} ${row.lastName}`.trim();
      events.push({
        id: row.booking.id,
        type: 'booking',
        title:
          row.booking.kind === 'private_lesson'
            ? `Clase privada · ${memberName}`
            : `Reserva · ${memberName}`,
        kind: row.booking.kind,
        status: row.booking.status,
        startsAt: row.booking.startsAt,
        endsAt: row.booking.endsAt,
        facilityId: row.booking.facilityId,
        facilityName: row.facilityName,
        coachUserId: row.booking.coachUserId,
        coachName: row.coachName ?? null,
        programId: row.booking.programId,
        memberId: row.booking.memberId,
        memberName,
        reason: null,
      });
    }
  }

  // --- Staff blocks ------------------------------------------------------
  if ((!parsed.kind || parsed.kind === 'staff_block') && !parsed.programId) {
    const includeBlocks = clubWide || isCoachRole;
    if (includeBlocks) {
      const blockConditions = [
        eq(staffBlocks.organizationId, ctx.organizationId),
        sql`${staffBlocks.startsAt} < ${rangeEnd} and ${staffBlocks.endsAt} > ${rangeStart}`,
      ];
      if (parsed.facilityId) {
        blockConditions.push(eq(staffBlocks.resourceType, 'facility'));
        blockConditions.push(eq(staffBlocks.resourceId, parsed.facilityId));
      }
      if (parsed.coachUserId) {
        blockConditions.push(eq(staffBlocks.resourceType, 'coach'));
        blockConditions.push(eq(staffBlocks.resourceId, parsed.coachUserId));
      }
      if (!clubWide && ctx.user.id) {
        blockConditions.push(eq(staffBlocks.resourceType, 'coach'));
        blockConditions.push(eq(staffBlocks.resourceId, ctx.user.id));
      }
      const blockRows = await executor
        .select()
        .from(staffBlocks)
        .where(and(...blockConditions))
        .orderBy(asc(staffBlocks.startsAt));
      const resourceNames = await loadResourceNames(executor, ctx.organizationId, blockRows);
      for (const block of blockRows) {
        const isFacility = block.resourceType === 'facility';
        events.push({
          id: block.id,
          type: 'staff_block',
          title: block.reason,
          kind: 'staff_block',
          status: 'blocked',
          startsAt: block.startsAt,
          endsAt: block.endsAt,
          facilityId: isFacility ? block.resourceId : null,
          facilityName: isFacility ? (resourceNames.facility.get(block.resourceId) ?? null) : null,
          coachUserId: !isFacility ? block.resourceId : null,
          coachName: !isFacility ? (resourceNames.coach.get(block.resourceId) ?? null) : null,
          programId: null,
          memberId: null,
          memberName: null,
          reason: block.reason,
        });
      }
    }
  }

  events.sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.title.localeCompare(b.title),
  );
  return { from, to, events };
}

async function loadResourceNames(
  executor: DbExecutor,
  organizationId: string,
  blocks: Array<{ resourceType: 'facility' | 'coach' | 'member'; resourceId: string }>,
): Promise<{ facility: Map<string, string>; coach: Map<string, string> }> {
  const facilityIds = [
    ...new Set(blocks.filter((b) => b.resourceType === 'facility').map((b) => b.resourceId)),
  ];
  const coachIds = [
    ...new Set(blocks.filter((b) => b.resourceType === 'coach').map((b) => b.resourceId)),
  ];
  const facility = new Map<string, string>();
  const coach = new Map<string, string>();
  if (facilityIds.length > 0) {
    const rows = await executor
      .select({ id: facilities.id, name: facilities.name })
      .from(facilities)
      .where(
        and(eq(facilities.organizationId, organizationId), inArray(facilities.id, facilityIds)),
      );
    for (const row of rows) facility.set(row.id, row.name);
  }
  if (coachIds.length > 0) {
    const rows = await executor
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, coachIds));
    for (const row of rows) coach.set(row.id, row.name);
  }
  return { facility, coach };
}

export interface CatalogProgramDetail {
  program: CatalogProgram;
  sessions: SessionView[];
  enrolledCount: number;
  members: Array<{ id: string; fullName: string }>;
  enrollments: Enrollment[];
  waitlist: WaitlistEntry[];
  offers: WaitlistOfferView[];
}

/**
 * Member-facing program detail: active program, sessions, live availability
 * and the participation state (enrollments / waitlist) of the caller's scope.
 */
export async function getCatalogProgramDetail(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<CatalogProgramDetail> {
  if (!ctx.permissions.includes('classes:view')) throw forbidden('classes:view');
  if (!isUuid(programId)) throw new NotFoundError(PROGRAM_NOT_FOUND);
  const [row] = await executor
    .select({
      program: programs,
      facilityName: facilities.name,
    })
    .from(programs)
    .leftJoin(
      facilities,
      and(
        eq(facilities.id, programs.facilityId),
        eq(facilities.organizationId, programs.organizationId),
      ),
    )
    .where(and(eq(programs.id, programId), eq(programs.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(PROGRAM_NOT_FOUND);
  const clubWide = isClubWide(ctx);
  const program = row.program;
  if (
    (!program.active && !clubWide) ||
    !['group_class', 'clinic', 'camp', 'event'].includes(program.kind)
  ) {
    throw new NotFoundError(PROGRAM_NOT_FOUND);
  }

  const coachName = program.coachUserId
    ? ((
        await executor
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, program.coachUserId))
          .limit(1)
      )[0]?.name ?? null)
    : null;

  const [enrolledRow] = await executor
    .select({ value: count() })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.organizationId, ctx.organizationId),
        eq(enrollments.programId, program.id),
        eq(enrollments.status, 'active'),
      ),
    );
  const enrolledCount = Number(enrolledRow?.value ?? 0);
  const spotsLeft =
    program.capacity === null ? null : Math.max(0, program.capacity - enrolledCount);

  const coachUser = alias(users, 'catalog_coach');
  const sessionRows = await executor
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
  const sessions: SessionView[] = sessionRows.map((s) => ({
    id: s.session.id,
    programId: s.session.programId,
    startsAt: s.session.startsAt,
    endsAt: s.session.endsAt,
    facilityId: s.session.facilityId,
    facilityName: s.facilityName ?? null,
    coachUserId: s.session.coachUserId,
    coachName: s.coachName ?? null,
    capacity: s.session.capacity,
    status: s.session.status,
    enrolledCount,
  }));

  const scope = await resolveOwnScopeMemberIds(ctx, executor);
  const memberRows = scope.length
    ? await executor
        .select({ id: members.id, firstName: members.firstName, lastName: members.lastName })
        .from(members)
        .where(and(eq(members.organizationId, ctx.organizationId), inArray(members.id, scope)))
    : [];
  const participation = await getMemberProgramParticipation(ctx, [program.id], executor);
  const offers = (await listWaitlistOffersForScope(ctx, executor)).filter(
    (offer) => offer.programId === program.id,
  );

  return {
    program: {
      ...program,
      facilityName: row.facilityName ?? null,
      coachName,
      enrolledCount,
      spotsLeft,
      isFull: spotsLeft !== null && spotsLeft <= 0,
    },
    sessions,
    enrolledCount,
    members: memberRows.map((m) => ({
      id: m.id,
      fullName: `${m.firstName} ${m.lastName}`.trim(),
    })),
    enrollments: participation.enrollments,
    waitlist: participation.waitlist,
    offers,
  };
}
