import { and, asc, count, desc, eq, ilike, or } from 'drizzle-orm';
import { discounts, membershipPlans } from '@/db/schema';
import { getDb, isUniqueViolation, type DbExecutor } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import {
  createDiscountSchema,
  listDiscountsQuerySchema,
  updateDiscountSchema,
  type CreateDiscountInput,
  type ListDiscountsQuery,
  type UpdateDiscountInput,
} from './validation';
import { requireStaffPermission, type BillingActor } from './access';

export type Discount = typeof discounts.$inferSelect;

const DUPLICATE_NAME_MESSAGE = 'Ya existe un descuento con ese nombre en el club.';
const NOT_FOUND_MESSAGE = 'No se encontró el descuento solicitado.';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export interface DiscountListResult {
  items: Array<Discount & { planName: string | null }>;
  total: number;
  page: number;
  pageSize: number;
}

/** Discount management is restricted to roles with `discounts:manage` (finance/admin). */
export async function listDiscounts(
  ctx: BillingActor,
  query: Partial<ListDiscountsQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<DiscountListResult> {
  requireStaffPermission(ctx, 'discounts:manage');
  const parsed = parseInput(listDiscountsQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));

  const conditions = [eq(discounts.organizationId, ctx.organizationId)];
  const status = parsed.status ?? 'all';
  if (status === 'active') conditions.push(eq(discounts.active, true));
  if (status === 'archived') conditions.push(eq(discounts.active, false));
  if (parsed.scope) conditions.push(eq(discounts.scope, parsed.scope));
  if (parsed.category) conditions.push(eq(discounts.category, parsed.category));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    conditions.push(or(ilike(discounts.name, term), ilike(discounts.reason, term))!);
  }
  const where = and(...conditions);

  const [totalRow] = await executor.select({ value: count() }).from(discounts).where(where);
  const rows = await executor
    .select({ discount: discounts, planName: membershipPlans.name })
    .from(discounts)
    .leftJoin(
      membershipPlans,
      and(
        eq(membershipPlans.id, discounts.planId),
        eq(membershipPlans.organizationId, discounts.organizationId),
      ),
    )
    .where(where)
    .orderBy(desc(discounts.active), asc(discounts.name), asc(discounts.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: rows.map((row) => ({ ...row.discount, planName: row.planName ?? null })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

export async function getDiscount(
  ctx: BillingActor,
  discountId: string,
  executor: DbExecutor = getDb(),
): Promise<Discount & { planName: string | null }> {
  requireStaffPermission(ctx, 'discounts:manage');
  if (!isUuid(discountId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const [row] = await executor
    .select({ discount: discounts, planName: membershipPlans.name })
    .from(discounts)
    .leftJoin(
      membershipPlans,
      and(
        eq(membershipPlans.id, discounts.planId),
        eq(membershipPlans.organizationId, discounts.organizationId),
      ),
    )
    .where(and(eq(discounts.id, discountId), eq(discounts.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return { ...row.discount, planName: row.planName ?? null };
}

async function assertPlanExists(
  executor: DbExecutor,
  organizationId: string,
  planId: string | null,
): Promise<void> {
  if (!planId) return;
  const [plan] = await executor
    .select({ id: membershipPlans.id })
    .from(membershipPlans)
    .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.organizationId, organizationId)))
    .limit(1);
  if (!plan) {
    throw new ValidationError('El plan seleccionado no existe.', [
      { path: 'planId', message: 'El plan seleccionado no existe.' },
    ]);
  }
}

export async function createDiscount(
  ctx: BillingActor,
  input: CreateDiscountInput,
): Promise<Discount> {
  requireStaffPermission(ctx, 'discounts:manage');
  const parsed = parseInput(createDiscountSchema, input);
  try {
    return await getDb().transaction(async (tx) => {
      await assertPlanExists(tx, ctx.organizationId, parsed.planId);
      const [row] = await tx
        .insert(discounts)
        .values({
          organizationId: ctx.organizationId,
          name: parsed.name,
          reason: parsed.reason,
          type: parsed.type,
          value: parsed.value,
          scope: parsed.scope,
          planId: parsed.planId,
          category: parsed.category,
          active: parsed.active,
          createdByUserId: ctx.user.id,
        })
        .returning();
      if (!row) throw new Error('No se pudo crear el descuento.');
      await logAudit(ctx, 'discount.create', { type: 'discount', id: row.id }, { after: row }, tx);
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(DUPLICATE_NAME_MESSAGE);
    throw error;
  }
}

const DISCOUNT_EDITABLE_FIELDS = [
  'name',
  'reason',
  'type',
  'value',
  'scope',
  'planId',
  'category',
  'active',
] as const;

export async function updateDiscount(
  ctx: BillingActor,
  discountId: string,
  input: UpdateDiscountInput,
): Promise<Discount> {
  requireStaffPermission(ctx, 'discounts:manage');
  const parsed = parseInput(updateDiscountSchema, input);
  if (!isUuid(discountId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  try {
    return await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(discounts)
        .where(and(eq(discounts.id, discountId), eq(discounts.organizationId, ctx.organizationId)))
        .limit(1)
        .for('update');
      if (!existing) throw new NotFoundError(NOT_FOUND_MESSAGE);

      const merged: Discount = { ...existing };
      for (const field of DISCOUNT_EDITABLE_FIELDS) {
        const value = parsed[field];
        if (value !== undefined) (merged as Record<string, unknown>)[field] = value;
      }

      if (merged.type === 'percentage' && merged.value > 10_000) {
        throw new ValidationError('Un descuento porcentual no puede superar el 100 %.', [
          { path: 'value', message: 'Un descuento porcentual no puede superar el 100 %.' },
        ]);
      }
      if (merged.scope !== 'membership_plan' && merged.planId) {
        throw new ValidationError('Solo los descuentos de membresía se asocian a un plan.', [
          { path: 'planId', message: 'Solo los descuentos de membresía se asocian a un plan.' },
        ]);
      }
      if (parsed.planId !== undefined) {
        await assertPlanExists(tx, ctx.organizationId, parsed.planId);
      }

      const changes: Partial<typeof discounts.$inferInsert> = { updatedAt: new Date() };
      const changedFields: string[] = [];
      for (const field of DISCOUNT_EDITABLE_FIELDS) {
        const value = parsed[field];
        if (value === undefined) continue;
        if ((existing as Record<string, unknown>)[field] !== value) changedFields.push(field);
        (changes as Record<string, unknown>)[field] = value;
      }
      if (changedFields.length === 0) return existing;

      const [row] = await tx
        .update(discounts)
        .set(changes)
        .where(and(eq(discounts.id, existing.id), eq(discounts.organizationId, ctx.organizationId)))
        .returning();
      if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);

      await logAudit(
        ctx,
        'discount.update',
        { type: 'discount', id: row.id },
        { before: existing, after: row, changedFields },
        tx,
      );
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(DUPLICATE_NAME_MESSAGE);
    throw error;
  }
}

export async function setDiscountActive(
  ctx: BillingActor,
  discountId: string,
  active: boolean,
): Promise<Discount> {
  return updateDiscount(ctx, discountId, { active });
}
