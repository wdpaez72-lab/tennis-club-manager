import { and, asc, count, eq, gt, inArray, max, sql } from 'drizzle-orm';
import { enrollments, members, programSessions, programs, waitlistEntries } from '@/db/schema';
import {
  getDb,
  isExclusionViolation,
  isUniqueViolation,
  type DbExecutor,
  type Transaction,
} from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import {
  emitEnrollmentCancelled,
  emitEnrollmentConfirmed,
  emitWaitlistOffer,
  emitWaitlistOfferExpired,
} from '@/modules/notifications/events';
import { createChargeRecord } from '@/modules/finance/charges';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';
import {
  canOverridePolicy,
  forbidden,
  isClubWide,
  resolveActingMember,
  type SchedulingActor,
} from './access';
import { isLateCancellation, isWithinHorizon } from './recurrence';
import { buildSystemBillingActor } from '@/modules/finance/billing';
import { hasResourceConflict, insertResourceBlock } from './resource-blocks';
import { getProgram } from './programs';
import {
  cancelEnrollmentSchema,
  enrollSchema,
  joinWaitlistSchema,
  SESSION_BASED_KINDS,
  type EnrollInput,
  type JoinWaitlistInput,
} from './validation';
import type { Enrollment, Program, WaitlistEntry } from './programs';

const PROGRAM_NOT_FOUND = 'No se encontró el programa solicitado.';
const ENROLLMENT_NOT_FOUND = 'No se encontró la inscripción solicitada.';
const WAITLIST_NOT_FOUND = 'No se encontró la entrada de lista de espera.';
const FULL_MESSAGE = 'El programa está lleno. Puedes unirte a la lista de espera.';
const HORIZON_MESSAGE = 'La fecha está fuera del horizonte de inscripción permitido.';
const CONFLICT_MESSAGE = 'El miembro ya tiene otro compromiso en el horario de este programa.';

export interface EnrollmentView extends Enrollment {
  memberName: string;
  memberEmail: string | null;
}

export interface WaitlistEntryView extends WaitlistEntry {
  memberName: string;
  memberEmail: string | null;
}

export interface WaitlistOfferView {
  entryId: string;
  programId: string;
  programName: string;
  memberId: string;
  memberName: string;
  expiresAt: Date;
}

function policyFor(program: Program, ctx: SchedulingActor) {
  return {
    horizonDays: program.bookingHorizonDays ?? ctx.settings.bookingHorizonDays,
    cancellationWindowHours:
      program.cancellationWindowHours ?? ctx.settings.cancellationWindowHours,
    offerExpiryHours: program.waitlistOfferExpiryHours ?? ctx.settings.waitlistOfferExpiryHours,
  };
}

async function lockProgram(
  tx: Transaction,
  organizationId: string,
  programId: string,
): Promise<Program | null> {
  if (!isUuid(programId)) return null;
  const [program] = await tx
    .select()
    .from(programs)
    .where(and(eq(programs.id, programId), eq(programs.organizationId, organizationId)))
    .limit(1)
    .for('update');
  return program ?? null;
}

async function activeEnrollmentCount(
  executor: DbExecutor,
  organizationId: string,
  programId: string,
): Promise<number> {
  const [row] = await executor
    .select({ value: count() })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.organizationId, organizationId),
        eq(enrollments.programId, programId),
        eq(enrollments.status, 'active'),
      ),
    );
  return Number(row?.value ?? 0);
}

async function upcomingSessions(
  executor: DbExecutor,
  organizationId: string,
  programId: string,
  now: Date,
) {
  return executor
    .select()
    .from(programSessions)
    .where(
      and(
        eq(programSessions.organizationId, organizationId),
        eq(programSessions.programId, programId),
        eq(programSessions.status, 'scheduled'),
        gt(programSessions.endsAt, now),
      ),
    )
    .orderBy(asc(programSessions.startsAt));
}

async function memberHasConflict(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
  sessions: Array<{ startsAt: Date; endsAt: Date }>,
): Promise<boolean> {
  for (const session of sessions) {
    if (
      await hasResourceConflict(executor, {
        organizationId,
        resources: [{ resourceType: 'member', resourceId: memberId }],
        startsAt: session.startsAt,
        endsAt: session.endsAt,
      })
    ) {
      return true;
    }
  }
  return false;
}

interface CreateEnrollmentOptions {
  enrolledByUserId: string | null;
  overrideReason?: string | null;
  /** Waitlist acceptance already validated capacity/conflicts and skips the horizon rule. */
  skipHorizonCheck?: boolean;
  source: 'direct' | 'waitlist';
}

interface CreatedEnrollment {
  enrollment: Enrollment;
}

async function createEnrollmentInTx(
  tx: Transaction,
  ctx: SchedulingActor,
  program: Program,
  member: typeof members.$inferSelect,
  options: CreateEnrollmentOptions,
): Promise<CreatedEnrollment> {
  if (!SESSION_BASED_KINDS.includes(program.kind)) {
    throw new ValidationError('Este programa se reserva por horarios, no admite inscripción.', [
      { path: 'programId', message: 'Este programa no admite inscripción.' },
    ]);
  }
  if (!program.active) {
    throw new ConflictError('El programa no está activo.');
  }
  if (member.status !== 'active') {
    throw new ConflictError('El miembro está inactivo y no puede inscribirse.');
  }

  const now = new Date();
  const today = getDateKeyInTimeZone(now, ctx.settings.timezone);
  const policy = policyFor(program, ctx);

  // Capacity and horizon are policy rules: staff with `bookings:override` may
  // override them with an audited reason. Member time conflicts are physical
  // and can never be overridden.
  const overridden: string[] = [];
  const overrideRequested = Boolean(
    options.overrideReason && options.overrideReason.trim().length >= 3,
  );
  const canOverride = canOverridePolicy(ctx);

  if (!options.skipHorizonCheck) {
    const sessions = await upcomingSessions(tx, ctx.organizationId, program.id, now);
    if (sessions.length === 0) {
      throw new ConflictError('El programa no tiene sesiones futuras disponibles.');
    }
    const firstDate = getDateKeyInTimeZone(sessions[0]!.startsAt, ctx.settings.timezone);
    if (!isWithinHorizon(firstDate, today, policy.horizonDays)) {
      if (canOverride && overrideRequested) overridden.push('horizon');
      else throw new ConflictError(HORIZON_MESSAGE);
    }
  }

  if (program.capacity !== null) {
    const active = await activeEnrollmentCount(tx, ctx.organizationId, program.id);
    if (active >= program.capacity) {
      if (canOverride && overrideRequested) overridden.push('capacity');
      else throw new ConflictError(FULL_MESSAGE);
    }
  }

  const [existing] = await tx
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.organizationId, ctx.organizationId),
        eq(enrollments.programId, program.id),
        eq(enrollments.memberId, member.id),
        eq(enrollments.status, 'active'),
      ),
    )
    .limit(1);
  if (existing) {
    throw new ConflictError('El miembro ya está inscrito en este programa.');
  }

  const [enrollment] = await tx
    .insert(enrollments)
    .values({
      organizationId: ctx.organizationId,
      programId: program.id,
      memberId: member.id,
      enrolledByUserId: options.enrolledByUserId,
      status: 'active',
      billingCadence: program.billingCadence,
      priceCents: program.priceCents,
      startDate: program.startDate,
      endDate: program.endDate,
    })
    .returning();
  if (!enrollment) throw new Error('No se pudo crear la inscripción.');

  // Occupy the member's calendar for every upcoming session (conflicts raise
  // SQLSTATE 23P01 from the exclusion constraint and roll back the enrollment).
  const sessions = await upcomingSessions(tx, ctx.organizationId, program.id, now);
  for (const session of sessions) {
    await insertResourceBlock(tx, {
      organizationId: ctx.organizationId,
      resourceType: 'member',
      resourceId: member.id,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      sourceType: 'program_session',
      sourceId: session.id,
    });
  }

  if (enrollment.priceCents > 0) {
    await createChargeRecord(
      tx,
      { organizationId: ctx.organizationId, userId: ctx.user.id },
      {
        memberId: member.id,
        type: 'class_tuition',
        description: `Inscripción: ${program.name}`,
        amountCents: enrollment.priceCents,
        discountCents: 0,
        dueDate: today,
        sourceType: 'enrollment',
        sourceId: enrollment.id,
        dedupeKey: `enrollment:${enrollment.id}`,
      },
    );
  }

  await emitEnrollmentConfirmed(tx, ctx, {
    memberId: member.id,
    memberName: `${member.firstName} ${member.lastName}`.trim(),
    enrollmentId: enrollment.id,
    programId: program.id,
    programName: program.name,
    priceCents: enrollment.priceCents,
  });

  await logAudit(
    ctx,
    'enrollment.create',
    { type: 'enrollment', id: enrollment.id },
    {
      after: enrollment,
      source: options.source,
      overriddenRules: overridden,
      overrideReason: overridden.length > 0 ? options.overrideReason : undefined,
    },
    tx,
  );
  return { enrollment };
}

/**
 * Enroll a member in a program. Staff with `enrollments:manage` may enroll any
 * member (with optional policy override + reason when they hold
 * `bookings:override`); members with `enrollments:self` enroll themselves or a
 * linked junior. The program row is locked so concurrent enrollments cannot
 * exceed capacity; member time conflicts are rejected by the exclusion
 * constraint and rolled back as a whole.
 */
export async function enrollMember(
  ctx: SchedulingActor,
  input: EnrollInput,
): Promise<EnrollmentView> {
  const isManager = isClubWide(ctx) && ctx.permissions.includes('enrollments:manage');
  const canSelf = ctx.permissions.includes('enrollments:self');
  if (!isManager && !canSelf) throw forbidden('enrollments:manage');
  const parsed = parseInput(enrollSchema, input);
  const member = await resolveActingMember(ctx, parsed.memberId);
  const overrideReason = isManager ? parsed.overrideReason : null;
  if (!isManager && parsed.overrideReason) {
    throw forbidden('bookings:override');
  }

  try {
    const enrollment = await getDb().transaction(async (tx) => {
      const program = await lockProgram(tx, ctx.organizationId, parsed.programId);
      if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
      return createEnrollmentInTx(tx, ctx, program, member, {
        enrolledByUserId: ctx.user.id,
        overrideReason,
        source: 'direct',
      });
    });
    const [row] = await getDb()
      .select({
        enrollment: enrollments,
        firstName: members.firstName,
        lastName: members.lastName,
        email: members.email,
      })
      .from(enrollments)
      .innerJoin(members, eq(members.id, enrollments.memberId))
      .where(eq(enrollments.id, enrollment.enrollment.id))
      .limit(1);
    return {
      ...enrollment.enrollment,
      memberName: row ? `${row.firstName} ${row.lastName}`.trim() : '',
      memberEmail: row?.email ?? null,
    };
  } catch (error) {
    if (isExclusionViolation(error)) throw new ConflictError(CONFLICT_MESSAGE);
    if (isUniqueViolation(error)) {
      throw new ConflictError('El miembro ya está inscrito en este programa.');
    }
    throw error;
  }
}

/** Cancel an active enrollment, release the member's blocks and offer the waitlist. */
export async function cancelEnrollment(
  ctx: SchedulingActor,
  enrollmentId: string,
  input: { reason?: string | null; overrideReason?: string | null } = {},
): Promise<Enrollment> {
  if (!isUuid(enrollmentId)) throw new NotFoundError(ENROLLMENT_NOT_FOUND);
  const isManager = isClubWide(ctx) && ctx.permissions.includes('enrollments:manage');
  const canSelf = ctx.permissions.includes('enrollments:self');
  if (!isManager && !canSelf) throw forbidden('enrollments:manage');
  const parsed = parseInput(cancelEnrollmentSchema, input);

  return getDb().transaction(async (tx) => {
    const [preview] = await tx
      .select()
      .from(enrollments)
      .where(
        and(eq(enrollments.id, enrollmentId), eq(enrollments.organizationId, ctx.organizationId)),
      )
      .limit(1);
    if (!preview) throw new NotFoundError(ENROLLMENT_NOT_FOUND);
    if (!isManager) {
      const scope = await resolveOwnScopeMemberIds(ctx, tx);
      if (!scope.includes(preview.memberId)) throw new NotFoundError(ENROLLMENT_NOT_FOUND);
    }
    const program = await lockProgram(tx, ctx.organizationId, preview.programId);
    if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
    const [enrollment] = await tx
      .select()
      .from(enrollments)
      .where(
        and(eq(enrollments.id, enrollmentId), eq(enrollments.organizationId, ctx.organizationId)),
      )
      .limit(1)
      .for('update');
    if (!enrollment) throw new NotFoundError(ENROLLMENT_NOT_FOUND);
    if (enrollment.status !== 'active') {
      throw new ConflictError('La inscripción ya no está activa.');
    }

    const now = new Date();
    const sessions = await upcomingSessions(tx, ctx.organizationId, program.id, now);
    const policy = policyFor(program, ctx);
    const computedLate = sessions[0]
      ? isLateCancellation(sessions[0].startsAt, now, policy.cancellationWindowHours)
      : false;
    const overrideRequested = Boolean(
      parsed.overrideReason && parsed.overrideReason.trim().length >= 3,
    );
    const appliedOverride =
      computedLate && isManager && canOverridePolicy(ctx) && overrideRequested;
    if (!isManager && parsed.overrideReason) throw forbidden('bookings:override');
    const late = computedLate && !appliedOverride;

    // Release every member occupancy block tied to this program's sessions.
    await tx.execute(sql`
      delete from resource_blocks
      where organization_id = ${ctx.organizationId}
        and resource_type = 'member'
        and resource_id = ${enrollment.memberId}
        and source_type = 'program_session'
        and source_id in (
          select id from program_sessions
          where organization_id = ${ctx.organizationId} and program_id = ${program.id}
        )
    `);

    const [updated] = await tx
      .update(enrollments)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledByUserId: ctx.user.id,
        lateCancellation: late,
        cancelReason: parsed.reason ?? null,
        updatedAt: now,
      })
      .where(
        and(eq(enrollments.id, enrollment.id), eq(enrollments.organizationId, ctx.organizationId)),
      )
      .returning();
    if (!updated) throw new NotFoundError(ENROLLMENT_NOT_FOUND);

    await logAudit(
      ctx,
      'enrollment.cancel',
      { type: 'enrollment', id: updated.id },
      {
        programId: program.id,
        memberId: enrollment.memberId,
        late,
        reason: parsed.reason ?? null,
        overrideReason: appliedOverride ? parsed.overrideReason : undefined,
      },
      tx,
    );

    const [cancelledMember] = await tx
      .select({ firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(
        and(eq(members.id, enrollment.memberId), eq(members.organizationId, ctx.organizationId)),
      )
      .limit(1);
    await emitEnrollmentCancelled(tx, ctx, {
      memberId: enrollment.memberId,
      memberName: `${cancelledMember?.firstName ?? ''} ${cancelledMember?.lastName ?? ''}`.trim(),
      enrollmentId: updated.id,
      programId: program.id,
      programName: program.name,
    });

    if (program.waitlistEnabled) {
      await offerNextWaitlistEntry(tx, ctx, program);
    }
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Waitlist
// ---------------------------------------------------------------------------

/**
 * Offer the freed seat to the first waiting entry (`position`, then FIFO).
 * The offer expires after the program/org offer window. Must run inside the
 * transaction that freed the seat so capacity and offer stay consistent.
 */
export async function offerNextWaitlistEntry(
  tx: Transaction,
  ctx: SchedulingActor,
  program: Program,
): Promise<WaitlistEntry | null> {
  // Only offer a seat when one is actually free (an over-capacity staff
  // override being cancelled does not free a regular seat).
  if (program.capacity !== null) {
    const active = await activeEnrollmentCount(tx, ctx.organizationId, program.id);
    if (active >= program.capacity) return null;
  }
  const [next] = await tx
    .select()
    .from(waitlistEntries)
    .where(
      and(
        eq(waitlistEntries.organizationId, ctx.organizationId),
        eq(waitlistEntries.programId, program.id),
        eq(waitlistEntries.status, 'waiting'),
      ),
    )
    .orderBy(asc(waitlistEntries.position), asc(waitlistEntries.createdAt), asc(waitlistEntries.id))
    .limit(1)
    .for('update');
  if (!next) return null;

  const now = new Date();
  const { offerExpiryHours } = policyFor(program, ctx);
  const expiresAt = new Date(now.getTime() + Math.max(1, offerExpiryHours) * 3_600_000);
  const [offered] = await tx
    .update(waitlistEntries)
    .set({
      status: 'offered',
      offeredAt: now,
      offerExpiresAt: expiresAt,
      updatedAt: now,
    })
    .where(
      and(eq(waitlistEntries.id, next.id), eq(waitlistEntries.organizationId, ctx.organizationId)),
    )
    .returning();
  if (!offered) return null;

  const [offeredMember] = await tx
    .select({ firstName: members.firstName, lastName: members.lastName })
    .from(members)
    .where(and(eq(members.id, offered.memberId), eq(members.organizationId, ctx.organizationId)))
    .limit(1);
  await emitWaitlistOffer(tx, ctx, {
    memberId: offered.memberId,
    memberName: `${offeredMember?.firstName ?? ''} ${offeredMember?.lastName ?? ''}`.trim(),
    entryId: offered.id,
    programId: program.id,
    programName: program.name,
    expiresAt,
  });
  await logAudit(
    ctx,
    'waitlist.offer',
    { type: 'waitlist_entry', id: offered.id },
    { programId: program.id, memberId: offered.memberId, expiresAt: expiresAt.toISOString() },
    tx,
  );
  return offered;
}

/** Join the waitlist of a full program. Members act for their own scope. */
export async function joinWaitlist(
  ctx: SchedulingActor,
  input: JoinWaitlistInput,
): Promise<WaitlistEntryView> {
  const isManager = isClubWide(ctx) && ctx.permissions.includes('enrollments:manage');
  const canJoin =
    ctx.permissions.includes('waitlist:join') || ctx.permissions.includes('enrollments:self');
  if (!isManager && !canJoin) throw forbidden('waitlist:join');
  const parsed = parseInput(joinWaitlistSchema, input);
  const member = await resolveActingMember(ctx, parsed.memberId);

  try {
    const entry = await getDb().transaction(async (tx) => {
      const program = await lockProgram(tx, ctx.organizationId, parsed.programId);
      if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
      if (!program.active) throw new ConflictError('El programa no está activo.');
      if (!SESSION_BASED_KINDS.includes(program.kind)) {
        throw new ValidationError('Este programa no admite lista de espera.', [
          { path: 'programId', message: 'Este programa no admite lista de espera.' },
        ]);
      }
      if (!program.waitlistEnabled) {
        throw new ConflictError('Este programa no tiene lista de espera.');
      }
      if (member.status !== 'active') {
        throw new ConflictError('El miembro está inactivo y no puede unirse a la lista de espera.');
      }
      const [existingEnrollment] = await tx
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.organizationId, ctx.organizationId),
            eq(enrollments.programId, program.id),
            eq(enrollments.memberId, member.id),
            eq(enrollments.status, 'active'),
          ),
        )
        .limit(1);
      if (existingEnrollment) {
        throw new ConflictError('El miembro ya está inscrito en este programa.');
      }
      const [existingEntry] = await tx
        .select({ id: waitlistEntries.id })
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.organizationId, ctx.organizationId),
            eq(waitlistEntries.programId, program.id),
            eq(waitlistEntries.memberId, member.id),
            inArray(waitlistEntries.status, ['waiting', 'offered']),
          ),
        )
        .limit(1);
      if (existingEntry) {
        throw new ConflictError('El miembro ya está en la lista de espera de este programa.');
      }
      const active = await activeEnrollmentCount(tx, ctx.organizationId, program.id);
      if (program.capacity !== null && active < program.capacity) {
        throw new ConflictError('El programa tiene cupos disponibles; inscríbete directamente.');
      }
      const [positionRow] = await tx
        .select({ value: max(waitlistEntries.position) })
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.organizationId, ctx.organizationId),
            eq(waitlistEntries.programId, program.id),
          ),
        );
      const position = Number(positionRow?.value ?? 0) + 1;
      const [row] = await tx
        .insert(waitlistEntries)
        .values({
          organizationId: ctx.organizationId,
          programId: program.id,
          memberId: member.id,
          position,
          status: 'waiting',
        })
        .returning();
      if (!row) throw new Error('No se pudo crear la entrada de lista de espera.');
      await logAudit(
        ctx,
        'waitlist.join',
        { type: 'waitlist_entry', id: row.id },
        { programId: program.id, memberId: member.id, position },
        tx,
      );
      return row;
    });
    return {
      ...entry,
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      memberEmail: member.email,
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('El miembro ya está en la lista de espera de este programa.');
    }
    throw error;
  }
}

export type AcceptOfferOutcome =
  | { status: 'accepted'; enrollment: Enrollment }
  | { status: 'expired' | 'conflict' | 'unavailable'; message: string };

/**
 * Accept a waitlist offer: checks the offer is still valid, re-checks physical
 * conflicts and capacity, and converts it into an enrollment atomically (with
 * its charge and member blocks). Expired/conflicted offers are closed and the
 * next waiting entry is offered immediately.
 */
export async function acceptWaitlistOffer(
  ctx: SchedulingActor,
  entryId: string,
): Promise<Enrollment> {
  if (!isUuid(entryId)) throw new NotFoundError(WAITLIST_NOT_FOUND);
  const isManager = isClubWide(ctx) && ctx.permissions.includes('enrollments:manage');
  const canSelf =
    ctx.permissions.includes('waitlist:join') || ctx.permissions.includes('enrollments:self');
  if (!isManager && !canSelf) throw forbidden('enrollments:manage');

  let outcome: AcceptOfferOutcome;
  try {
    outcome = await getDb().transaction(async (tx) => {
      const [preview] = await tx
        .select()
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.id, entryId),
            eq(waitlistEntries.organizationId, ctx.organizationId),
          ),
        )
        .limit(1);
      if (!preview) throw new NotFoundError(WAITLIST_NOT_FOUND);
      if (!isManager) {
        const scope = await resolveOwnScopeMemberIds(ctx, tx);
        if (!scope.includes(preview.memberId)) throw new NotFoundError(WAITLIST_NOT_FOUND);
      }
      const program = await lockProgram(tx, ctx.organizationId, preview.programId);
      if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
      const [entry] = await tx
        .select()
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.id, entryId),
            eq(waitlistEntries.organizationId, ctx.organizationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!entry) throw new NotFoundError(WAITLIST_NOT_FOUND);
      if (entry.status !== 'offered') {
        throw new ConflictError('La oferta de lista de espera ya no está disponible.');
      }
      const now = new Date();
      const closeAndAdvance = async (status: 'expired' | 'cancelled'): Promise<void> => {
        await tx
          .update(waitlistEntries)
          .set({ status, updatedAt: now })
          .where(
            and(
              eq(waitlistEntries.id, entry.id),
              eq(waitlistEntries.organizationId, ctx.organizationId),
            ),
          );
        await logAudit(
          ctx,
          status === 'expired' ? 'waitlist.expire' : 'waitlist.cancel',
          { type: 'waitlist_entry', id: entry.id },
          { programId: program.id, memberId: entry.memberId, reason: 'offer_not_usable' },
          tx,
        );
        await offerNextWaitlistEntry(tx, ctx, program);
      };

      if (!entry.offerExpiresAt || entry.offerExpiresAt.getTime() <= now.getTime()) {
        await closeAndAdvance('expired');
        return {
          status: 'expired',
          message: 'La oferta expiró. Pasamos al siguiente en la lista.',
        };
      }
      const [member] = await tx
        .select()
        .from(members)
        .where(and(eq(members.id, entry.memberId), eq(members.organizationId, ctx.organizationId)))
        .limit(1);
      if (!member || member.status !== 'active') {
        await closeAndAdvance('expired');
        return {
          status: 'unavailable',
          message: 'El miembro no está disponible para aceptar la oferta.',
        };
      }
      const capacityFull =
        program.capacity !== null &&
        (await activeEnrollmentCount(tx, ctx.organizationId, program.id)) >= program.capacity;
      if (capacityFull) {
        await closeAndAdvance('expired');
        return {
          status: 'conflict',
          message: 'El cupo ya fue ocupado. Pasamos al siguiente en la lista.',
        };
      }
      const sessions = await upcomingSessions(tx, ctx.organizationId, program.id, now);
      if (sessions.length === 0) {
        await closeAndAdvance('expired');
        return { status: 'unavailable', message: 'El programa ya no tiene sesiones disponibles.' };
      }
      if (await memberHasConflict(tx, ctx.organizationId, member.id, sessions)) {
        await closeAndAdvance('expired');
        return {
          status: 'conflict',
          message:
            'No pudimos aplicar la oferta porque el miembro tiene otro compromiso en ese horario.',
        };
      }

      const created = await createEnrollmentInTx(tx, ctx, program, member, {
        enrolledByUserId: ctx.user.id,
        skipHorizonCheck: true,
        source: 'waitlist',
      });
      const [accepted] = await tx
        .update(waitlistEntries)
        .set({ status: 'accepted', updatedAt: now })
        .where(
          and(
            eq(waitlistEntries.id, entry.id),
            eq(waitlistEntries.organizationId, ctx.organizationId),
          ),
        )
        .returning();
      await logAudit(
        ctx,
        'waitlist.accept',
        { type: 'waitlist_entry', id: entry.id },
        { programId: program.id, memberId: entry.memberId, enrollmentId: created.enrollment.id },
        tx,
      );
      void accepted;
      return { status: 'accepted', enrollment: created.enrollment };
    });
  } catch (error) {
    if (isExclusionViolation(error)) throw new ConflictError(CONFLICT_MESSAGE);
    if (isUniqueViolation(error))
      throw new ConflictError('El miembro ya está inscrito en este programa.');
    throw error;
  }

  if (outcome.status !== 'accepted') throw new ConflictError(outcome.message);
  return outcome.enrollment;
}

/** Leave the waitlist or decline an offer (offered entries pass the offer on). Was `waitlist.cancel`. */
export async function leaveWaitlist(ctx: SchedulingActor, entryId: string): Promise<WaitlistEntry> {
  if (!isUuid(entryId)) throw new NotFoundError(WAITLIST_NOT_FOUND);
  const isManager = isClubWide(ctx) && ctx.permissions.includes('enrollments:manage');
  const canSelf =
    ctx.permissions.includes('waitlist:join') || ctx.permissions.includes('enrollments:self');
  if (!isManager && !canSelf) throw forbidden('waitlist:join');

  return getDb().transaction(async (tx) => {
    const [preview] = await tx
      .select()
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.id, entryId),
          eq(waitlistEntries.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);
    if (!preview) throw new NotFoundError(WAITLIST_NOT_FOUND);
    if (!isManager) {
      const scope = await resolveOwnScopeMemberIds(ctx, tx);
      if (!scope.includes(preview.memberId)) throw new NotFoundError(WAITLIST_NOT_FOUND);
    }
    const program = await lockProgram(tx, ctx.organizationId, preview.programId);
    if (!program) throw new NotFoundError(PROGRAM_NOT_FOUND);
    const [entry] = await tx
      .select()
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.id, entryId),
          eq(waitlistEntries.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!entry) throw new NotFoundError(WAITLIST_NOT_FOUND);
    if (entry.status !== 'waiting' && entry.status !== 'offered') {
      throw new ConflictError('La entrada de lista de espera ya no está activa.');
    }
    const wasOffered = entry.status === 'offered';
    const [updated] = await tx
      .update(waitlistEntries)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(
        and(
          eq(waitlistEntries.id, entry.id),
          eq(waitlistEntries.organizationId, ctx.organizationId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError(WAITLIST_NOT_FOUND);
    await logAudit(
      ctx,
      wasOffered ? 'waitlist.decline' : 'waitlist.leave',
      { type: 'waitlist_entry', id: entry.id },
      { programId: program.id, memberId: entry.memberId, previousStatus: entry.status },
      tx,
    );
    if (wasOffered) await offerNextWaitlistEntry(tx, ctx, program);
    return updated;
  });
}

export interface WaitlistExpiryResult {
  expired: number;
  offered: number;
}

/**
 * Expire overdue waitlist offers and promote the next waiting entry for each
 * freed offer (nightly/recurring job `waitlist.expire_offers`). Idempotent.
 */
export async function expireWaitlistOffers(
  ctx: SchedulingActor,
  options: { now?: Date } = {},
): Promise<WaitlistExpiryResult> {
  if (!(isClubWide(ctx) && ctx.permissions.includes('enrollments:manage'))) {
    throw forbidden('enrollments:manage');
  }
  const now = options.now ?? new Date();
  return getDb().transaction(async (tx) => {
    const overdue = await tx
      .select({ id: waitlistEntries.id, programId: waitlistEntries.programId })
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.organizationId, ctx.organizationId),
          eq(waitlistEntries.status, 'offered'),
          sql`${waitlistEntries.offerExpiresAt} <= ${now}`,
        ),
      )
      .orderBy(asc(waitlistEntries.offerExpiresAt), asc(waitlistEntries.id));

    let expired = 0;
    let offered = 0;
    for (const candidate of overdue) {
      const program = await lockProgram(tx, ctx.organizationId, candidate.programId);
      if (!program) continue;
      const [entry] = await tx
        .select()
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.id, candidate.id),
            eq(waitlistEntries.organizationId, ctx.organizationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!entry || entry.status !== 'offered') continue;
      if (entry.offerExpiresAt && entry.offerExpiresAt.getTime() > now.getTime()) continue;
      await tx
        .update(waitlistEntries)
        .set({ status: 'expired', updatedAt: now })
        .where(
          and(
            eq(waitlistEntries.id, entry.id),
            eq(waitlistEntries.organizationId, ctx.organizationId),
          ),
        );
      await logAudit(
        ctx,
        'waitlist.expire',
        { type: 'waitlist_entry', id: entry.id },
        { programId: program.id, memberId: entry.memberId, expiredAt: now.toISOString() },
        tx,
      );
      const [expiredMember] = await tx
        .select({ firstName: members.firstName, lastName: members.lastName })
        .from(members)
        .where(and(eq(members.id, entry.memberId), eq(members.organizationId, ctx.organizationId)))
        .limit(1);
      await emitWaitlistOfferExpired(tx, ctx, {
        memberId: entry.memberId,
        memberName: `${expiredMember?.firstName ?? ''} ${expiredMember?.lastName ?? ''}`.trim(),
        entryId: entry.id,
        programId: program.id,
        programName: program.name,
        expiresAt: entry.offerExpiresAt ?? now,
      });
      expired += 1;
      const next = await offerNextWaitlistEntry(tx, ctx, program);
      if (next) offered += 1;
    }
    return { expired, offered };
  });
}

/** Worker handler for `waitlist.expire_offers`. */
export async function processWaitlistExpiryJob(
  organizationId: string,
): Promise<WaitlistExpiryResult> {
  const actor = await buildSystemBillingActor(organizationId);
  return expireWaitlistOffers(actor);
}

// ---------------------------------------------------------------------------
// Queries & member-facing data
// ---------------------------------------------------------------------------

export async function listProgramEnrollments(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<EnrollmentView[]> {
  // Access is enforced by the program read path (staff club-wide or assigned coach).
  await getProgram(ctx, programId, executor);
  const rows = await executor
    .select({
      enrollment: enrollments,
      firstName: members.firstName,
      lastName: members.lastName,
      email: members.email,
    })
    .from(enrollments)
    .innerJoin(members, eq(members.id, enrollments.memberId))
    .where(
      and(
        eq(enrollments.organizationId, ctx.organizationId),
        eq(enrollments.programId, programId),
        eq(enrollments.status, 'active'),
      ),
    )
    .orderBy(asc(enrollments.createdAt), asc(enrollments.id));
  return rows.map((row) => ({
    ...row.enrollment,
    memberName: `${row.firstName} ${row.lastName}`.trim(),
    memberEmail: row.email,
  }));
}

export async function listProgramWaitlist(
  ctx: SchedulingActor,
  programId: string,
  executor: DbExecutor = getDb(),
): Promise<WaitlistEntryView[]> {
  await getProgram(ctx, programId, executor);
  const rows = await executor
    .select({
      entry: waitlistEntries,
      firstName: members.firstName,
      lastName: members.lastName,
      email: members.email,
    })
    .from(waitlistEntries)
    .innerJoin(members, eq(members.id, waitlistEntries.memberId))
    .where(
      and(
        eq(waitlistEntries.organizationId, ctx.organizationId),
        eq(waitlistEntries.programId, programId),
        inArray(waitlistEntries.status, ['waiting', 'offered']),
      ),
    )
    .orderBy(asc(waitlistEntries.position), asc(waitlistEntries.createdAt));
  return rows.map((row) => ({
    ...row.entry,
    memberName: `${row.firstName} ${row.lastName}`.trim(),
    memberEmail: row.email,
  }));
}

/** Active, non-expired waitlist offers for the caller's own scope (self + linked juniors). */
export async function listWaitlistOffersForScope(
  ctx: SchedulingActor,
  executor: DbExecutor = getDb(),
): Promise<WaitlistOfferView[]> {
  const scope = await resolveOwnScopeMemberIds(ctx, executor);
  if (scope.length === 0) return [];
  const now = new Date();
  const rows = await executor
    .select({
      entry: waitlistEntries,
      programName: programs.name,
      firstName: members.firstName,
      lastName: members.lastName,
    })
    .from(waitlistEntries)
    .innerJoin(
      programs,
      and(
        eq(programs.id, waitlistEntries.programId),
        eq(programs.organizationId, waitlistEntries.organizationId),
      ),
    )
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
        eq(waitlistEntries.status, 'offered'),
        inArray(waitlistEntries.memberId, scope),
        sql`${waitlistEntries.offerExpiresAt} > ${now}`,
      ),
    )
    .orderBy(asc(waitlistEntries.offerExpiresAt));
  return rows
    .filter((row) => row.entry.offerExpiresAt !== null)
    .map((row) => ({
      entryId: row.entry.id,
      programId: row.entry.programId,
      programName: row.programName,
      memberId: row.entry.memberId,
      memberName: `${row.firstName} ${row.lastName}`.trim(),
      expiresAt: row.entry.offerExpiresAt!,
    }));
}

/** Enrollment/waitlist state for one member across session-based programs (catalog detail). */
export async function getMemberProgramParticipation(
  ctx: SchedulingActor,
  programIds: readonly string[],
  executor: DbExecutor = getDb(),
): Promise<{
  memberIds: string[];
  enrollments: Enrollment[];
  waitlist: WaitlistEntry[];
}> {
  const memberIds = await resolveOwnScopeMemberIds(ctx, executor);
  if (memberIds.length === 0 || programIds.length === 0) {
    return { memberIds, enrollments: [], waitlist: [] };
  }
  const [enrollmentRows, waitlistRows] = await Promise.all([
    executor
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.organizationId, ctx.organizationId),
          inArray(enrollments.programId, [...programIds]),
          inArray(enrollments.memberId, memberIds),
        ),
      ),
    executor
      .select()
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.organizationId, ctx.organizationId),
          inArray(waitlistEntries.programId, [...programIds]),
          inArray(waitlistEntries.memberId, memberIds),
          inArray(waitlistEntries.status, ['waiting', 'offered']),
        ),
      ),
  ]);
  return { memberIds, enrollments: enrollmentRows, waitlist: waitlistRows };
}
