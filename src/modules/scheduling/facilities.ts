import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { facilities, sports } from '@/db/schema';
import { getDb, isUniqueViolation, type DbExecutor } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { forbidden, isClubWide, requireSchedulingStaff, type SchedulingActor } from './access';
import {
  createFacilitySchema,
  listFacilitiesQuerySchema,
  updateFacilitySchema,
  type CreateFacilityInput,
  type UpdateFacilityInput,
} from './validation';

export type Facility = typeof facilities.$inferSelect;

const NOT_FOUND = 'No se encontró la instalación solicitada.';
const DUPLICATE_NAME = 'Ya existe una instalación con ese nombre en el club.';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** List facilities. Members/coaches only ever see active facilities. */
export async function listFacilities(
  ctx: SchedulingActor,
  query: Record<string, unknown> = {},
  executor: DbExecutor = getDb(),
): Promise<Facility[]> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  const parsed = parseInput(listFacilitiesQuerySchema, query);
  const clubWide = isClubWide(ctx);
  const status = clubWide ? (parsed.status ?? 'all') : 'active';

  const conditions = [eq(facilities.organizationId, ctx.organizationId)];
  if (status === 'active') conditions.push(eq(facilities.active, true));
  if (status === 'archived') conditions.push(eq(facilities.active, false));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    conditions.push(
      or(
        ilike(facilities.name, term),
        ilike(facilities.surface, term),
        ilike(facilities.notes, term),
      )!,
    );
  }
  return executor
    .select()
    .from(facilities)
    .where(and(...conditions))
    .orderBy(desc(facilities.active), asc(facilities.name), asc(facilities.id));
}

export async function getFacility(
  ctx: SchedulingActor,
  facilityId: string,
  executor: DbExecutor = getDb(),
): Promise<Facility> {
  if (!ctx.permissions.includes('bookings:view')) throw forbidden('bookings:view');
  if (!isUuid(facilityId)) throw new NotFoundError(NOT_FOUND);
  const [row] = await executor
    .select()
    .from(facilities)
    .where(and(eq(facilities.id, facilityId), eq(facilities.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row || (!row.active && !isClubWide(ctx))) throw new NotFoundError(NOT_FOUND);
  return row;
}

export async function findFacility(
  executor: DbExecutor,
  organizationId: string,
  facilityId: string,
): Promise<Facility | null> {
  if (!isUuid(facilityId)) return null;
  const [row] = await executor
    .select()
    .from(facilities)
    .where(and(eq(facilities.id, facilityId), eq(facilities.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

async function assertSportExists(
  executor: DbExecutor,
  organizationId: string,
  sportKey: string,
): Promise<void> {
  const [sport] = await executor
    .select({ id: sports.id })
    .from(sports)
    .where(and(eq(sports.organizationId, organizationId), eq(sports.key, sportKey)))
    .limit(1);
  if (!sport) {
    throw new ValidationError('El deporte seleccionado no está habilitado en el club.', [
      { path: 'sportKey', message: 'El deporte seleccionado no está habilitado en el club.' },
    ]);
  }
}

export async function createFacility(
  ctx: SchedulingActor,
  input: CreateFacilityInput,
): Promise<Facility> {
  requireSchedulingStaff(ctx, 'bookings:manage');
  const parsed = parseInput(createFacilitySchema, input);
  try {
    return await getDb().transaction(async (tx) => {
      await assertSportExists(tx, ctx.organizationId, parsed.sportKey);
      const [row] = await tx
        .insert(facilities)
        .values({
          organizationId: ctx.organizationId,
          name: parsed.name,
          sportKey: parsed.sportKey,
          facilityType: parsed.facilityType,
          surface: parsed.surface,
          indoor: parsed.indoor,
          hourlyFeeCents: parsed.hourlyFeeCents,
          active: parsed.active,
          notes: parsed.notes,
        })
        .returning();
      if (!row) throw new Error('No se pudo crear la instalación.');
      await logAudit(ctx, 'facility.create', { type: 'facility', id: row.id }, { after: row }, tx);
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(DUPLICATE_NAME);
    throw error;
  }
}

const EDITABLE = [
  'name',
  'facilityType',
  'surface',
  'indoor',
  'hourlyFeeCents',
  'active',
  'notes',
] as const;

export async function updateFacility(
  ctx: SchedulingActor,
  facilityId: string,
  input: UpdateFacilityInput,
): Promise<Facility> {
  requireSchedulingStaff(ctx, 'bookings:manage');
  const parsed = parseInput(updateFacilitySchema, input);
  if (!isUuid(facilityId)) throw new NotFoundError(NOT_FOUND);
  try {
    return await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(facilities)
        .where(
          and(eq(facilities.id, facilityId), eq(facilities.organizationId, ctx.organizationId)),
        )
        .limit(1)
        .for('update');
      if (!existing) throw new NotFoundError(NOT_FOUND);
      const changes: Partial<typeof facilities.$inferInsert> = {};
      const changedFields: string[] = [];
      for (const field of EDITABLE) {
        const value = parsed[field];
        if (value === undefined) continue;
        if ((existing as Record<string, unknown>)[field] !== value) changedFields.push(field);
        (changes as Record<string, unknown>)[field] = value;
      }
      if (changedFields.length === 0) return existing;
      const [row] = await tx
        .update(facilities)
        .set({ ...changes, updatedAt: new Date() })
        .where(
          and(eq(facilities.id, existing.id), eq(facilities.organizationId, ctx.organizationId)),
        )
        .returning();
      if (!row) throw new NotFoundError(NOT_FOUND);
      await logAudit(
        ctx,
        'facility.update',
        { type: 'facility', id: row.id },
        { before: existing, after: row, changedFields },
        tx,
      );
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(DUPLICATE_NAME);
    throw error;
  }
}

export async function setFacilityActive(
  ctx: SchedulingActor,
  facilityId: string,
  active: boolean,
): Promise<Facility> {
  return updateFacility(ctx, facilityId, { active });
}
