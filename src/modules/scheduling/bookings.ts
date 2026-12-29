import { and, asc, count, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { bookings, facilities, members, programSessions, staffBlocks, users } from '@/db/schema';
import { getDb, isExclusionViolation, type DbExecutor } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { endOfDayInTimeZone, getDateKeyInTimeZone, startOfDayInTimeZone } from '@/lib/dates';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { emitBookingCancelled, emitBookingConfirmed } from '@/modules/notifications/events';
import { createChargeRecord } from '@/modules/finance/charges';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';
import {
  canOverridePolicy,
  forbidden,
  isClubWide,
  memberInScope,
  requireSchedulingStaff,
  resolveActingMember,
  type SchedulingActor,
} from './access';
import { addMinutes, computeBookingPrice, isLateCancellation, isWithinHorizon } from './recurrence';
import {
  deleteBlocksForSources,
  hasResourceConflict,
  insertResourceBlock,
  type BlockResourceRef,
} from './resource-blocks';
import { assertCoachEligible, findProgram } from './programs';
import { findFacility } from './facilities';
import {
  cancelBookingSchema,
  createBookingSchema,
  createStaffBlockSchema,
  listBookingsQuerySchema,
  listStaffBlocksQuerySchema,
  type CreateBookingInput,
  type CreateStaffBlockInput,
} from './validation';

export type Booking = typeof bookings.$inferSelect;
export type StaffBlock = typeof staffBlocks.$inferSelect;

const BOOKING_NOT_FOUND = 'No se encontró la reserva solicitada.';
const BLOCK_NOT_FOUND = 'No se encontró el bloqueo solicitado.';
const SLOT_CONFLICT =
  'El horario se solapa con otra reserva, sesión o bloqueo. Elige otro horario.';
const PAST_MESSAGE = 'La reserva debe ser para una fecha y hora futuras.';

export interface BookingListItem extends Booking {
  memberName: string;
  facilityName: string;
  coachName: string | null;
}

export interface BookingPage {
  items: BookingListItem[];
  total: number;
  page: number;
  pageSize: number;
}

function bookingPermissions(ctx: SchedulingActor): { manager: boolean; memberSelf: boolean } {
  const clubWide = isClubWide(ctx);
  return {
    manager:
      clubWide &&
      (ctx.permissions.includes('bookings:manage') ||
        ctx.permissions.includes('bookings:book_for_members')),
    memberSelf: ctx.permissions.includes('bookings:self'),
  };
}

async function hydrateBookings(
  executor: DbExecutor,
  organizationId: string,
  rows: Booking[],
): Promise<BookingListItem[]> {
  if (rows.length === 0) return [];
  const facilityIds = [...new Set(rows.map((r) => r.facilityId))];
  const memberIds = [...new Set(rows.map((r) => r.memberId))];
  const coachIds = [
    ...new Set(rows.map((r) => r.coachUserId).filter((id): id is string => Boolean(id))),
  ];
  const [facilityRows, memberRows, coachRows] = await Promise.all([
    executor
      .select({ id: facilities.id, name: facilities.name })
      .from(facilities)
      .where(
        and(eq(facilities.organizationId, organizationId), inArray(facilities.id, facilityIds)),
      ),
    executor
      .select({ id: members.id, firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.organizationId, organizationId), inArray(members.id, memberIds))),
    coachIds.length
      ? executor
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, coachIds))
      : Promise.resolve([]),
  ]);
  const facilityName = new Map(facilityRows.map((f) => [f.id, f.name]));
  const memberName = new Map(memberRows.map((m) => [m.id, `${m.firstName} ${m.lastName}`.trim()]));
  const coachName = new Map(coachRows.map((c) => [c.id, c.name]));
  return rows.map((row) => ({
    ...row,
    memberName: memberName.get(row.memberId) ?? '',
    facilityName: facilityName.get(row.facilityId) ?? '',
    coachName: row.coachUserId ? (coachName.get(row.coachUserId) ?? null) : null,
  }));
}

export async function getBooking(
  ctx: SchedulingActor,
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<BookingListItem> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  if (!isUuid(bookingId)) throw new NotFoundError(BOOKING_NOT_FOUND);
  const [row] = await executor
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(BOOKING_NOT_FOUND);
  if (!isClubWide(ctx)) {
    const coachOwn = row.coachUserId !== null && row.coachUserId === ctx.user.id;
    const allowed = coachOwn || (await memberInScope(ctx, row.memberId, executor));
    if (!allowed) throw new NotFoundError(BOOKING_NOT_FOUND);
  }
  const [hydrated] = await hydrateBookings(executor, ctx.organizationId, [row]);
  return hydrated!;
}

/**
 * Create a private lesson or facility reservation. Validates horizon, member
 * scope, coach/facility references and physical conflicts, inserts facility/
 * coach/member occupancy rows atomically (exclusion constraint is the final
 * arbiter), snapshots the price, creates the charge when price > 0 and queues a
 * confirmation notification.
 */
export async function createBooking(
  ctx: SchedulingActor,
  input: CreateBookingInput,
): Promise<BookingListItem> {
  const perms = bookingPermissions(ctx);
  if (!perms.manager && !perms.memberSelf) throw forbidden('bookings:self');
  const parsed = parseInput(createBookingSchema, input);
  const member = await resolveActingMember(ctx, parsed.memberId);
  const startsAt = new Date(parsed.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    throw new ValidationError('Ingresa una fecha y hora de inicio válidas.', [
      { path: 'startsAt', message: 'Ingresa una fecha y hora de inicio válidas.' },
    ]);
  }
  const endsAt = addMinutes(startsAt, parsed.durationMinutes);
  const now = new Date();
  if (startsAt.getTime() <= now.getTime()) {
    throw new ValidationError(PAST_MESSAGE, [{ path: 'startsAt', message: PAST_MESSAGE }]);
  }

  try {
    const bookingId = await getDb().transaction(async (tx) => {
      let facilityId = parsed.facilityId ?? null;
      let coachUserId: string | null = null;
      let priceCents = 0;
      let programName: string | null = null;
      let programHorizon: number | null = null;

      if (parsed.kind === 'private_lesson') {
        const program = parsed.programId
          ? await findProgram(tx, ctx.organizationId, parsed.programId)
          : null;
        if (!program || program.kind !== 'private_lesson' || !program.active) {
          throw new ValidationError('Selecciona un programa de clase privada activo.', [
            { path: 'programId', message: 'Selecciona un programa de clase privada activo.' },
          ]);
        }
        facilityId = facilityId ?? program.facilityId;
        coachUserId = parsed.coachUserId ?? program.coachUserId;
        priceCents = computeBookingPrice({
          kind: 'private_lesson',
          programPriceCents: program.priceCents,
          hourlyFeeCents: 0,
          durationMinutes: parsed.durationMinutes,
        });
        programName = program.name;
        programHorizon = program.bookingHorizonDays;
        if (!coachUserId) {
          throw new ValidationError('Selecciona el entrenador de la clase privada.', [
            { path: 'coachUserId', message: 'Selecciona el entrenador de la clase privada.' },
          ]);
        }
        await assertCoachEligible(tx, ctx.organizationId, coachUserId);
      } else {
        if (!facilityId) {
          throw new ValidationError('Selecciona la instalación a reservar.', [
            { path: 'facilityId', message: 'Selecciona la instalación a reservar.' },
          ]);
        }
      }

      if (!facilityId) {
        throw new ValidationError('Selecciona la instalación de la reserva.', [
          { path: 'facilityId', message: 'Selecciona la instalación de la reserva.' },
        ]);
      }
      const facility = await findFacility(tx, ctx.organizationId, facilityId);
      if (!facility || !facility.active) {
        throw new ValidationError('La instalación seleccionada no está disponible.', [
          { path: 'facilityId', message: 'La instalación seleccionada no está disponible.' },
        ]);
      }
      if (parsed.kind === 'facility_reservation') {
        priceCents = computeBookingPrice({
          kind: 'facility_reservation',
          programPriceCents: null,
          hourlyFeeCents: facility.hourlyFeeCents,
          durationMinutes: parsed.durationMinutes,
        });
      }

      // Policy rules: horizon (override allowed for staff with an audited reason).
      const todayKey = getDateKeyInTimeZone(now, ctx.settings.timezone);
      const startDateKey = getDateKeyInTimeZone(startsAt, ctx.settings.timezone);
      const horizonDays = programHorizon ?? ctx.settings.bookingHorizonDays;
      const overridden: string[] = [];
      const overrideRequested = Boolean(
        parsed.overrideReason && parsed.overrideReason.trim().length >= 3,
      );
      if (!isWithinHorizon(startDateKey, todayKey, horizonDays)) {
        if (canOverridePolicy(ctx) && overrideRequested) overridden.push('horizon');
        else {
          throw new ConflictError(
            `La fecha está fuera del horizonte de reserva permitido (${horizonDays} días).`,
          );
        }
      }

      // Physical conflicts are never overridable.
      const resources: BlockResourceRef[] = [
        { resourceType: 'facility', resourceId: facility.id },
        { resourceType: 'member', resourceId: member.id },
        ...(coachUserId ? [{ resourceType: 'coach' as const, resourceId: coachUserId }] : []),
      ];
      if (
        await hasResourceConflict(tx, {
          organizationId: ctx.organizationId,
          resources,
          startsAt,
          endsAt,
        })
      ) {
        throw new ConflictError(SLOT_CONFLICT);
      }

      const [booking] = await tx
        .insert(bookings)
        .values({
          organizationId: ctx.organizationId,
          kind: parsed.kind,
          memberId: member.id,
          programId: parsed.programId ?? null,
          coachUserId,
          facilityId: facility.id,
          startsAt,
          endsAt,
          status: 'scheduled',
          priceCents,
          createdByUserId: ctx.user.id,
          notes: parsed.notes,
        })
        .returning();
      if (!booking) throw new Error('No se pudo crear la reserva.');

      for (const resource of resources) {
        await insertResourceBlock(tx, {
          organizationId: ctx.organizationId,
          ...resource,
          startsAt,
          endsAt,
          sourceType: 'booking',
          sourceId: booking.id,
        });
      }

      let chargeId: string | null = null;
      if (priceCents > 0) {
        const chargeResult = await createChargeRecord(
          tx,
          { organizationId: ctx.organizationId, userId: ctx.user.id },
          {
            memberId: member.id,
            type: parsed.kind === 'private_lesson' ? 'private_lesson' : 'facility_fee',
            description:
              parsed.kind === 'private_lesson'
                ? `Clase privada: ${programName ?? 'Entrenamiento'}`
                : `Reserva de ${facility.name}`,
            amountCents: priceCents,
            discountCents: 0,
            dueDate: todayKey,
            sourceType: 'booking',
            sourceId: booking.id,
            dedupeKey: `booking:${booking.id}`,
          },
        );
        chargeId = chargeResult.charge.id;
        await tx
          .update(bookings)
          .set({ chargeId, updatedAt: new Date() })
          .where(eq(bookings.id, booking.id));
      }

      await emitBookingConfirmed(tx, ctx, {
        memberId: member.id,
        memberName: `${member.firstName} ${member.lastName}`.trim(),
        bookingId: booking.id,
        kind: parsed.kind,
        startsAt,
        resourceName: programName ?? facility.name,
        priceCents,
      });
      await logAudit(
        ctx,
        'booking.create',
        { type: 'booking', id: booking.id },
        {
          after: { ...booking, chargeId },
          actorKind:
            perms.manager && ctx.permissions.includes('bookings:manage') ? 'staff' : 'member',
          overriddenRules: overridden,
          overrideReason: overridden.length > 0 ? parsed.overrideReason : undefined,
        },
        tx,
      );
      return booking.id;
    });
    const hydrated = await getBooking(ctx, bookingId);
    return hydrated;
  } catch (error) {
    if (isExclusionViolation(error)) throw new ConflictError(SLOT_CONFLICT);
    throw error;
  }
}

/**
 * Cancel a booking: releases its occupancy rows (so the slot can be rebooked)
 * and flags late cancellations inside the cancellation window. Staff may
 * override the late flag with a reason; members cannot. No automatic charge.
 */
export async function cancelBooking(
  ctx: SchedulingActor,
  bookingId: string,
  input: { reason?: string | null; overrideReason?: string | null } = {},
): Promise<Booking> {
  if (!isUuid(bookingId)) throw new NotFoundError(BOOKING_NOT_FOUND);
  const perms = bookingPermissions(ctx);
  const staffCancel = perms.manager;
  const memberCancel = perms.memberSelf && ctx.permissions.includes('bookings:view');
  if (!staffCancel && !memberCancel) throw forbidden('bookings:self');
  const parsed = parseInput(cancelBookingSchema, input);

  return getDb().transaction(async (tx) => {
    const [preview] = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, ctx.organizationId)))
      .limit(1);
    if (!preview) throw new NotFoundError(BOOKING_NOT_FOUND);
    if (!staffCancel) {
      if (!(await memberInScope(ctx, preview.memberId, tx)))
        throw new NotFoundError(BOOKING_NOT_FOUND);
    }
    if (!staffCancel && parsed.overrideReason) throw forbidden('bookings:override');

    const [booking] = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!booking) throw new NotFoundError(BOOKING_NOT_FOUND);
    if (booking.status !== 'scheduled') {
      throw new ConflictError('La reserva ya no está activa.');
    }

    let windowHours = ctx.settings.cancellationWindowHours;
    if (booking.programId) {
      const program = await findProgram(tx, ctx.organizationId, booking.programId);
      if (
        program?.cancellationWindowHours !== null &&
        program?.cancellationWindowHours !== undefined
      ) {
        windowHours = program.cancellationWindowHours;
      }
    }
    const now = new Date();
    const computedLate = isLateCancellation(booking.startsAt, now, windowHours);
    const overrideRequested = Boolean(
      parsed.overrideReason && parsed.overrideReason.trim().length >= 3,
    );
    const appliedOverride =
      staffCancel && computedLate && canOverridePolicy(ctx) && overrideRequested;
    const late = computedLate && !appliedOverride;

    await deleteBlocksForSources(tx, ctx.organizationId, 'booking', [booking.id]);
    const [updated] = await tx
      .update(bookings)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledByUserId: ctx.user.id,
        lateCancellation: late,
        cancelReason: parsed.reason ?? null,
        updatedAt: now,
      })
      .where(and(eq(bookings.id, booking.id), eq(bookings.organizationId, ctx.organizationId)))
      .returning();
    if (!updated) throw new NotFoundError(BOOKING_NOT_FOUND);

    const [bookingMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.id, booking.memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    let cancelResourceName = 'Reserva';
    if (booking.programId) {
      const program = await findProgram(tx, ctx.organizationId, booking.programId);
      cancelResourceName = program?.name ?? cancelResourceName;
    } else if (booking.facilityId) {
      const facility = await findFacility(tx, ctx.organizationId, booking.facilityId);
      cancelResourceName = facility?.name ?? cancelResourceName;
    }
    await emitBookingCancelled(tx, ctx, {
      memberId: booking.memberId,
      memberName: `${bookingMember?.firstName ?? ''} ${bookingMember?.lastName ?? ''}`.trim(),
      bookingId: booking.id,
      kind: booking.kind,
      startsAt: booking.startsAt,
      resourceName: cancelResourceName,
      late,
    });
    await logAudit(
      ctx,
      'booking.cancel',
      { type: 'booking', id: booking.id },
      {
        late,
        lateComputed: computedLate,
        reason: parsed.reason ?? null,
        overrideReason: appliedOverride ? parsed.overrideReason : undefined,
        byStaff: staffCancel,
      },
      tx,
    );
    return updated;
  });
}

/** List bookings within the actor's scope (staff: all; coach: own lessons; member: own scope). */
export async function listBookings(
  ctx: SchedulingActor,
  query: Record<string, unknown> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<BookingPage> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  const parsed = parseInput(listBookingsQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const clubWide = isClubWide(ctx);
  const conditions = [eq(bookings.organizationId, ctx.organizationId)];

  if (!clubWide) {
    const isCoach = ctx.roles.includes('coach') || ctx.permissions.includes('classes:manage_own');
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (isCoach) {
      const coachClause = ctx.user.id ? eq(bookings.coachUserId, ctx.user.id) : sql`false`;
      if (scope.length > 0) conditions.push(or(coachClause, inArray(bookings.memberId, scope))!);
      else conditions.push(coachClause);
    } else if (scope.length > 0) {
      conditions.push(inArray(bookings.memberId, scope));
    } else {
      return { items: [], total: 0, page, pageSize };
    }
  }
  if (parsed.memberId) conditions.push(eq(bookings.memberId, parsed.memberId));
  if (parsed.facilityId) conditions.push(eq(bookings.facilityId, parsed.facilityId));
  if (parsed.coachUserId) conditions.push(eq(bookings.coachUserId, parsed.coachUserId));
  if (parsed.status) conditions.push(eq(bookings.status, parsed.status));
  if (parsed.from) {
    conditions.push(
      gte(
        bookings.startsAt,
        startOfDayInTimeZone(new Date(`${parsed.from}T12:00:00Z`), ctx.settings.timezone),
      ),
    );
  }
  if (parsed.to) {
    const endRef = new Date(`${parsed.to}T12:00:00Z`);
    conditions.push(lte(bookings.startsAt, endOfDayInTimeZone(endRef, ctx.settings.timezone)));
  }
  const where = and(...conditions);
  const [totalRow] = await executor.select({ value: count() }).from(bookings).where(where);
  const rows = await executor
    .select()
    .from(bookings)
    .where(where)
    .orderBy(desc(bookings.startsAt), asc(bookings.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: await hydrateBookings(executor, ctx.organizationId, rows),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/** Staff block of a facility or coach; creates the matching occupancy row atomically. */
export async function createStaffBlock(
  ctx: SchedulingActor,
  input: CreateStaffBlockInput,
): Promise<StaffBlock> {
  requireSchedulingStaff(ctx, 'bookings:block');
  const parsed = parseInput(createStaffBlockSchema, input);
  const startsAt = new Date(parsed.startsAt);
  const endsAt = new Date(parsed.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new ValidationError('El rango del bloqueo no es válido.', [
      { path: 'endsAt', message: 'La hora de fin debe ser posterior a la hora de inicio.' },
    ]);
  }
  try {
    return await getDb().transaction(async (tx) => {
      if (parsed.resourceType === 'facility') {
        const facility = await findFacility(tx, ctx.organizationId, parsed.resourceId);
        if (!facility) {
          throw new ValidationError('La instalación seleccionada no existe.', [
            { path: 'resourceId', message: 'La instalación seleccionada no existe.' },
          ]);
        }
      } else {
        await assertCoachEligible(tx, ctx.organizationId, parsed.resourceId);
      }
      if (
        await hasResourceConflict(tx, {
          organizationId: ctx.organizationId,
          resources: [{ resourceType: parsed.resourceType, resourceId: parsed.resourceId }],
          startsAt,
          endsAt,
        })
      ) {
        throw new ConflictError(SLOT_CONFLICT);
      }
      const [block] = await tx
        .insert(staffBlocks)
        .values({
          organizationId: ctx.organizationId,
          resourceType: parsed.resourceType,
          resourceId: parsed.resourceId,
          startsAt,
          endsAt,
          reason: parsed.reason,
          createdByUserId: ctx.user.id,
        })
        .returning();
      if (!block) throw new Error('No se pudo crear el bloqueo.');
      await insertResourceBlock(tx, {
        organizationId: ctx.organizationId,
        resourceType: parsed.resourceType,
        resourceId: parsed.resourceId,
        startsAt,
        endsAt,
        sourceType: 'staff_block',
        sourceId: block.id,
      });
      await logAudit(
        ctx,
        'staff_block.create',
        { type: 'staff_block', id: block.id },
        { after: block },
        tx,
      );
      return block;
    });
  } catch (error) {
    if (isExclusionViolation(error)) throw new ConflictError(SLOT_CONFLICT);
    throw error;
  }
}

/** Cancel a staff block and release its occupancy rows. */
export async function cancelStaffBlock(ctx: SchedulingActor, blockId: string): Promise<void> {
  requireSchedulingStaff(ctx, 'bookings:block');
  if (!isUuid(blockId)) throw new NotFoundError(BLOCK_NOT_FOUND);
  await getDb().transaction(async (tx) => {
    const [block] = await tx
      .select()
      .from(staffBlocks)
      .where(and(eq(staffBlocks.id, blockId), eq(staffBlocks.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!block) throw new NotFoundError(BLOCK_NOT_FOUND);
    await deleteBlocksForSources(tx, ctx.organizationId, 'staff_block', [block.id]);
    await tx
      .delete(staffBlocks)
      .where(and(eq(staffBlocks.id, block.id), eq(staffBlocks.organizationId, ctx.organizationId)));
    await logAudit(
      ctx,
      'staff_block.cancel',
      { type: 'staff_block', id: block.id },
      { before: block },
      tx,
    );
  });
}

export async function listStaffBlocks(
  ctx: SchedulingActor,
  query: Record<string, unknown> = {},
  executor: DbExecutor = getDb(),
): Promise<StaffBlock[]> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  const parsed = parseInput(listStaffBlocksQuerySchema, query);
  const clubWide = isClubWide(ctx);
  if (!clubWide && !ctx.roles.includes('coach')) throw forbidden('bookings:view');
  const conditions = [eq(staffBlocks.organizationId, ctx.organizationId)];
  if (!clubWide) {
    conditions.push(eq(staffBlocks.resourceType, 'coach'));
    conditions.push(eq(staffBlocks.resourceId, ctx.user.id ?? ''));
  }
  if (parsed.resourceType) conditions.push(eq(staffBlocks.resourceType, parsed.resourceType));
  if (parsed.from) {
    const start = startOfDayInTimeZone(new Date(`${parsed.from}T12:00:00Z`), ctx.settings.timezone);
    conditions.push(gte(staffBlocks.endsAt, start));
  }
  if (parsed.to) {
    const end = endOfDayInTimeZone(new Date(`${parsed.to}T12:00:00Z`), ctx.settings.timezone);
    conditions.push(lte(staffBlocks.startsAt, end));
  }
  return executor
    .select()
    .from(staffBlocks)
    .where(and(...conditions))
    .orderBy(asc(staffBlocks.startsAt));
}

/** Sessions that would conflict with a planned range for the given resources (helper for UI hints). */
export async function listConflictingSessionIds(
  executor: DbExecutor,
  organizationId: string,
  resources: readonly BlockResourceRef[],
  startsAt: Date,
  endsAt: Date,
): Promise<string[]> {
  if (resources.length === 0) return [];
  const ids = new Set<string>();
  for (const resource of resources) {
    if (resource.resourceType === 'member') continue;
    const rows = await executor
      .select({ id: programSessions.id })
      .from(programSessions)
      .where(
        and(
          eq(programSessions.organizationId, organizationId),
          eq(programSessions.status, 'scheduled'),
          resource.resourceType === 'facility'
            ? eq(programSessions.facilityId, resource.resourceId)
            : eq(programSessions.coachUserId, resource.resourceId),
          sql`${programSessions.startsAt} < ${endsAt} and ${programSessions.endsAt} > ${startsAt}`,
        ),
      );
    for (const row of rows) ids.add(row.id);
  }
  return [...ids];
}
