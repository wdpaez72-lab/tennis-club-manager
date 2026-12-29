import { and, eq } from 'drizzle-orm';
import { attendanceRecords, enrollments, programSessions } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { forbidden, isClubWide, type SchedulingActor } from './access';
import { markAttendanceSchema, type MarkAttendanceInput } from './validation';

export type AttendanceRecord = typeof attendanceRecords.$inferSelect;

const SESSION_NOT_FOUND = 'No se encontró la sesión solicitada.';

/** True when the actor may mark attendance for a session (club manager/admin or its coach). */
export async function canMarkSessionAttendance(
  ctx: SchedulingActor,
  session: { coachUserId: string | null },
): Promise<boolean> {
  if (isClubWide(ctx) && ctx.permissions.includes('classes:manage')) return true;
  return Boolean(
    ctx.permissions.includes('classes:manage_own') &&
    ctx.user.id &&
    session.coachUserId === ctx.user.id,
  );
}

/**
 * Mark (or update) a member's attendance for a program session. Allowed for
 * club-wide staff with `classes:manage` or the session's coach holding
 * `classes:manage_own`. Only actively enrolled members of the program can be
 * marked; marking the same pair again updates the status (idempotent upsert).
 */
export async function markAttendance(
  ctx: SchedulingActor,
  sessionId: string,
  input: MarkAttendanceInput,
  executor: DbExecutor = getDb(),
): Promise<AttendanceRecord> {
  if (!isUuid(sessionId)) throw new NotFoundError(SESSION_NOT_FOUND);
  const parsed = parseInput(markAttendanceSchema, input);
  const run = async (tx: DbExecutor) => {
    const [session] = await tx
      .select()
      .from(programSessions)
      .where(
        and(
          eq(programSessions.id, sessionId),
          eq(programSessions.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);
    if (!session) throw new NotFoundError(SESSION_NOT_FOUND);
    if (!(await canMarkSessionAttendance(ctx, session))) {
      throw forbidden('classes:manage_own');
    }
    if (session.status === 'cancelled') {
      throw new ConflictError('No se puede registrar asistencia en una sesión cancelada.');
    }
    const [enrollment] = await tx
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.organizationId, ctx.organizationId),
          eq(enrollments.programId, session.programId),
          eq(enrollments.memberId, parsed.memberId),
          eq(enrollments.status, 'active'),
        ),
      )
      .limit(1);
    if (!enrollment) {
      throw new ValidationError('El miembro no está inscrito activamente en este programa.', [
        { path: 'memberId', message: 'El miembro no está inscrito en este programa.' },
      ]);
    }
    const now = new Date();
    const [record] = await tx
      .insert(attendanceRecords)
      .values({
        organizationId: ctx.organizationId,
        programSessionId: session.id,
        memberId: parsed.memberId,
        status: parsed.status,
        markedByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [attendanceRecords.programSessionId, attendanceRecords.memberId],
        set: { status: parsed.status, markedByUserId: ctx.user.id, updatedAt: now },
      })
      .returning();
    if (!record) throw new Error('No se pudo registrar la asistencia.');
    await logAudit(
      ctx,
      'attendance.mark',
      { type: 'program_session', id: session.id },
      { memberId: parsed.memberId, status: parsed.status },
      tx,
    );
    return record;
  };

  if (executor === getDb()) {
    return getDb().transaction((tx) => run(tx));
  }
  return run(executor);
}

export async function listSessionAttendance(
  ctx: SchedulingActor,
  sessionId: string,
  executor: DbExecutor = getDb(),
): Promise<AttendanceRecord[]> {
  if (!isUuid(sessionId)) throw new NotFoundError(SESSION_NOT_FOUND);
  const [session] = await executor
    .select()
    .from(programSessions)
    .where(
      and(
        eq(programSessions.id, sessionId),
        eq(programSessions.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);
  if (!session) throw new NotFoundError(SESSION_NOT_FOUND);
  if (!(await canMarkSessionAttendance(ctx, session))) throw forbidden('classes:view');
  return executor
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.organizationId, ctx.organizationId),
        eq(attendanceRecords.programSessionId, sessionId),
      ),
    );
}
