import { and, asc, count, desc, eq, inArray, lte } from 'drizzle-orm';
import { charges, members } from '@/db/schema';
import { getDb, type DbExecutor, type Transaction } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import {
  createChargeSchema,
  listChargesQuerySchema,
  type ChargeStatus,
  type ChargeType,
  type CreateChargeInput,
  type ListChargesQuery,
} from './validation';

export type Charge = typeof charges.$inferSelect;

const NOT_FOUND_MESSAGE = 'No se encontró el cargo solicitado.';

/** Actor for trusted internal charge creation (subscriptions, future modules). */
export interface ChargeRecordActor {
  organizationId: string;
  /** User id for the audit trail, or `null` for background jobs. */
  userId: string | null;
}

export interface ChargeRecordInput {
  memberId: string;
  type: ChargeType;
  description: string;
  amountCents: number;
  discountCents?: number;
  dueDate: string;
  sourceType?: string | null;
  sourceId?: string | null;
  dedupeKey?: string | null;
}

export interface ChargeRecordResult {
  charge: Charge;
  /** `false` when an existing charge already owned the `dedupeKey`. */
  created: boolean;
}

/**
 * Idempotent charge creation used by trusted modules (billing run, subscription
 * joining fee, and Phase 3 enrollment/booking fees). When `dedupeKey` matches
 * an existing charge in the organization, the existing row is returned with
 * `created: false` instead of inserting a duplicate.
 */
export async function createChargeRecord(
  executor: DbExecutor,
  actor: ChargeRecordActor,
  input: ChargeRecordInput,
): Promise<ChargeRecordResult> {
  const amountCents = Math.trunc(input.amountCents);
  const discountCents = Math.trunc(input.discountCents ?? 0);
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new ValidationError('El monto del cargo no es válido.', [
      { path: 'amountCents', message: 'El monto del cargo no es válido.' },
    ]);
  }
  if (!Number.isSafeInteger(discountCents) || discountCents < 0 || discountCents > amountCents) {
    throw new ValidationError('El descuento no puede superar el valor del cargo.', [
      { path: 'discountCents', message: 'El descuento no puede superar el valor del cargo.' },
    ]);
  }

  const [member] = await executor
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, input.memberId), eq(members.organizationId, actor.organizationId)))
    .limit(1);
  if (!member) {
    throw new ValidationError('El miembro seleccionado no existe.', [
      { path: 'memberId', message: 'El miembro seleccionado no existe.' },
    ]);
  }

  const dedupeKey = input.dedupeKey ?? null;
  const values = {
    organizationId: actor.organizationId,
    memberId: input.memberId,
    type: input.type,
    description: input.description,
    amountCents,
    discountCents,
    dueDate: input.dueDate,
    sourceType: input.sourceType ?? null,
    sourceId: input.sourceId ?? null,
    status: 'open' as const,
    dedupeKey,
    createdByUserId: actor.userId,
  };

  let row: Charge | undefined;
  if (dedupeKey) {
    const [inserted] = await executor
      .insert(charges)
      .values(values)
      .onConflictDoNothing({ target: [charges.organizationId, charges.dedupeKey] })
      .returning();
    row = inserted;
    if (!row) {
      const [existing] = await executor
        .select()
        .from(charges)
        .where(
          and(eq(charges.organizationId, actor.organizationId), eq(charges.dedupeKey, dedupeKey)),
        )
        .limit(1);
      if (!existing) throw new Error('No se pudo recuperar el cargo existente.');
      return { charge: existing, created: false };
    }
  } else {
    const [inserted] = await executor.insert(charges).values(values).returning();
    row = inserted;
  }
  if (!row) throw new Error('No se pudo crear el cargo.');

  if (actor.userId) {
    await logAudit(
      { organizationId: actor.organizationId, user: { id: actor.userId } },
      'charge.create',
      { type: 'charge', id: row.id },
      { after: row },
      executor,
    );
  }
  return { charge: row, created: true };
}

/**
 * Create a manual/internal charge from the API or staff UI. Requires
 * `charges:manage`; a duplicate `dedupeKey` in the same organization is
 * rejected with 409 (use `createChargeRecord` for idempotent callers).
 */
export async function createCharge(ctx: BillingActor, input: CreateChargeInput): Promise<Charge> {
  requireStaffPermission(ctx, 'charges:manage');
  const parsed = parseInput(createChargeSchema, input);
  if (parsed.discountCents > parsed.amountCents) {
    throw new ValidationError('El descuento no puede superar el valor del cargo.', [
      { path: 'discountCents', message: 'El descuento no puede superar el valor del cargo.' },
    ]);
  }
  const result = await createChargeRecord(
    getDb(),
    { organizationId: ctx.organizationId, userId: ctx.user.id },
    { ...parsed, discountCents: parsed.discountCents },
  );
  if (!result.created) {
    throw new ConflictError('Ya existe un cargo con esa clave de deduplicación.');
  }
  return result.charge;
}

/** Cancel an open charge. Invoiced charges require voiding their invoice first. */
export async function cancelCharge(ctx: BillingActor, chargeId: string): Promise<Charge> {
  requireStaffPermission(ctx, 'charges:manage');
  if (!isUuid(chargeId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(charges)
      .where(and(eq(charges.id, chargeId), eq(charges.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError(NOT_FOUND_MESSAGE);
    if (existing.status === 'cancelled') {
      throw new ConflictError('El cargo ya está cancelado.');
    }
    if (existing.status === 'invoiced') {
      throw new ConflictError(
        'No se puede cancelar un cargo ya facturado. Anula la factura primero.',
      );
    }
    const [row] = await tx
      .update(charges)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(charges.id, existing.id), eq(charges.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);
    await logAudit(
      ctx,
      'charge.cancel',
      { type: 'charge', id: row.id },
      { before: { status: existing.status }, after: { status: row.status } },
      tx,
    );
    return row;
  });
}

export async function getCharge(
  ctx: BillingActor,
  chargeId: string,
  executor: DbExecutor = getDb(),
): Promise<Charge> {
  requireStaffPermission(ctx, 'charges:view');
  if (!isUuid(chargeId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const [row] = await executor
    .select()
    .from(charges)
    .where(and(eq(charges.id, chargeId), eq(charges.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return row;
}

export interface ChargeListItem extends Charge {
  memberName: string;
}

export interface ChargeListResult {
  items: ChargeListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** List charges for club-wide staff with `charges:view`. */
export async function listCharges(
  ctx: BillingActor,
  query: Partial<ListChargesQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<ChargeListResult> {
  requireStaffPermission(ctx, 'charges:view');
  const parsed = parseInput(listChargesQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));

  const conditions = [eq(charges.organizationId, ctx.organizationId)];
  if (parsed.memberId) conditions.push(eq(charges.memberId, parsed.memberId));
  if (parsed.status) conditions.push(eq(charges.status, parsed.status));
  if (parsed.type) conditions.push(eq(charges.type, parsed.type));
  const where = and(...conditions);

  const [totalRow] = await executor.select({ value: count() }).from(charges).where(where);
  const rows = await executor
    .select({ charge: charges, firstName: members.firstName, lastName: members.lastName })
    .from(charges)
    .innerJoin(
      members,
      and(eq(members.id, charges.memberId), eq(members.organizationId, charges.organizationId)),
    )
    .where(where)
    .orderBy(desc(charges.createdAt), asc(charges.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: rows.map((row) => ({
      ...row.charge,
      memberName: `${row.firstName} ${row.lastName}`.trim(),
    })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/**
 * Open charges for a member due on or before `asOfDate`, locked `FOR UPDATE`
 * in a stable order. Shared by the billing run and manual invoicing.
 */
export async function lockOpenChargesDue(
  tx: Transaction,
  organizationId: string,
  memberId: string,
  asOfDate: string,
): Promise<Charge[]> {
  return tx
    .select()
    .from(charges)
    .where(
      and(
        eq(charges.organizationId, organizationId),
        eq(charges.memberId, memberId),
        eq(charges.status, 'open'),
        lte(charges.dueDate, asOfDate),
      ),
    )
    .orderBy(asc(charges.dueDate), asc(charges.createdAt), asc(charges.id))
    .for('update');
}

/** Open charges for one member (all due dates) locked for invoicing. */
export async function lockOpenCharges(
  tx: Transaction,
  organizationId: string,
  memberId: string,
): Promise<Charge[]> {
  return tx
    .select()
    .from(charges)
    .where(
      and(
        eq(charges.organizationId, organizationId),
        eq(charges.memberId, memberId),
        eq(charges.status, 'open'),
      ),
    )
    .orderBy(asc(charges.dueDate), asc(charges.createdAt), asc(charges.id))
    .for('update');
}

export async function countChargesByStatus(
  executor: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<Record<ChargeStatus, number>> {
  const rows = await executor
    .select({ status: charges.status, value: count() })
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.memberId, memberId)))
    .groupBy(charges.status);
  const result: Record<ChargeStatus, number> = { open: 0, invoiced: 0, cancelled: 0 };
  for (const row of rows) result[row.status] = Number(row.value);
  return result;
}

/** Used by tests and actions to assert charge ownership. */
export async function findChargesByIds(
  executor: DbExecutor,
  organizationId: string,
  ids: string[],
): Promise<Charge[]> {
  if (ids.length === 0) return [];
  return executor
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), inArray(charges.id, ids)));
}
