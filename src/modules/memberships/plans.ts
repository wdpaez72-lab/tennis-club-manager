import { and, asc, count, desc, eq, ilike, or } from 'drizzle-orm';
import { membershipPlans } from '@/db/schema';
import { getDb, isUniqueViolation, type DbExecutor } from '@/lib/db';
import { ConflictError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { hasClubWideMemberScope, type MemberActor } from '@/modules/members/service';
import {
  createPlanSchema,
  listPlansQuerySchema,
  updatePlanSchema,
  type CreatePlanInput,
  type ListPlansQuery,
  type UpdatePlanInput,
} from './validation';
import { requireStaffPermission, type BillingActor } from './access';

export type MembershipPlan = typeof membershipPlans.$inferSelect;

const DUPLICATE_NAME_MESSAGE = 'Ya existe un plan con ese nombre en el club.';
const NOT_FOUND_MESSAGE = 'No se encontró el plan solicitado.';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export interface PlanListResult {
  items: MembershipPlan[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * List membership plans. Club-wide staff can filter by status; members (who
 * hold `plans:view` without staff scope) only ever see active plans.
 */
export async function listPlans(
  ctx: BillingActor,
  query: Partial<ListPlansQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<PlanListResult> {
  if (!ctx.permissions.includes('plans:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'plans:view' },
    });
  }
  const parsed = parseInput(listPlansQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const clubWide = requireClubWideView(ctx);

  const conditions = [eq(membershipPlans.organizationId, ctx.organizationId)];
  const status = clubWide ? (parsed.status ?? 'all') : 'active';
  if (!clubWide && parsed.status && parsed.status !== 'active') {
    return { items: [], total: 0, page, pageSize };
  }
  if (status === 'active') conditions.push(eq(membershipPlans.active, true));
  if (status === 'archived') conditions.push(eq(membershipPlans.active, false));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    conditions.push(
      or(ilike(membershipPlans.name, term), ilike(membershipPlans.description, term))!,
    );
  }

  const where = and(...conditions);
  const [totalRow] = await executor.select({ value: count() }).from(membershipPlans).where(where);
  const rows = await executor
    .select()
    .from(membershipPlans)
    .where(where)
    .orderBy(desc(membershipPlans.active), asc(membershipPlans.name), asc(membershipPlans.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { items: rows, total: Number(totalRow?.value ?? 0), page, pageSize };
}

function requireClubWideView(ctx: BillingActor): boolean {
  return hasClubWideMemberScope(ctx as MemberActor);
}

export async function getPlan(
  ctx: BillingActor,
  planId: string,
  executor: DbExecutor = getDb(),
): Promise<MembershipPlan> {
  if (!ctx.permissions.includes('plans:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'plans:view' },
    });
  }
  if (!isUuid(planId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  const [plan] = await executor
    .select()
    .from(membershipPlans)
    .where(
      and(eq(membershipPlans.id, planId), eq(membershipPlans.organizationId, ctx.organizationId)),
    )
    .limit(1);
  if (!plan) throw new NotFoundError(NOT_FOUND_MESSAGE);
  if (!plan.active && !requireClubWideView(ctx)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  return plan;
}

/** Look up a plan by id inside an organization without permission checks (internal). */
export async function findPlan(
  executor: DbExecutor,
  organizationId: string,
  planId: string,
): Promise<MembershipPlan | null> {
  if (!isUuid(planId)) return null;
  const [plan] = await executor
    .select()
    .from(membershipPlans)
    .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.organizationId, organizationId)))
    .limit(1);
  return plan ?? null;
}

export async function createPlan(
  ctx: BillingActor,
  input: CreatePlanInput,
): Promise<MembershipPlan> {
  requireStaffPermission(ctx, 'plans:manage');
  const parsed = parseInput(createPlanSchema, input);
  try {
    return await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(membershipPlans)
        .values({
          organizationId: ctx.organizationId,
          name: parsed.name,
          description: parsed.description,
          priceCents: parsed.priceCents,
          currency: ctx.settings.currency,
          billingPeriod: parsed.billingPeriod,
          joiningFeeCents: parsed.joiningFeeCents,
          gracePeriodDays: parsed.gracePeriodDays,
          active: parsed.active,
        })
        .returning();
      if (!row) throw new Error('No se pudo crear el plan.');
      await logAudit(
        ctx,
        'membership_plan.create',
        { type: 'membership_plan', id: row.id },
        { after: row },
        tx,
      );
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(DUPLICATE_NAME_MESSAGE);
    throw error;
  }
}

const PLAN_EDITABLE_FIELDS = [
  'name',
  'description',
  'priceCents',
  'billingPeriod',
  'joiningFeeCents',
  'gracePeriodDays',
  'active',
] as const;

export async function updatePlan(
  ctx: BillingActor,
  planId: string,
  input: UpdatePlanInput,
): Promise<MembershipPlan> {
  requireStaffPermission(ctx, 'plans:manage');
  const parsed = parseInput(updatePlanSchema, input);
  if (!isUuid(planId)) throw new NotFoundError(NOT_FOUND_MESSAGE);
  try {
    return await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(membershipPlans)
        .where(
          and(
            eq(membershipPlans.id, planId),
            eq(membershipPlans.organizationId, ctx.organizationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!existing) throw new NotFoundError(NOT_FOUND_MESSAGE);

      const changes: Partial<Record<(typeof PLAN_EDITABLE_FIELDS)[number], unknown>> = {};
      for (const field of PLAN_EDITABLE_FIELDS) {
        const value = parsed[field];
        if (value !== undefined) changes[field] = value;
      }
      const changedFields = PLAN_EDITABLE_FIELDS.filter(
        (field) =>
          field in changes &&
          (existing as Record<string, unknown>)[field] !==
            (changes as Record<string, unknown>)[field],
      );
      if (changedFields.length === 0) return existing;

      const [row] = await tx
        .update(membershipPlans)
        .set({
          ...(changes as Partial<typeof membershipPlans.$inferInsert>),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(membershipPlans.id, existing.id),
            eq(membershipPlans.organizationId, ctx.organizationId),
          ),
        )
        .returning();
      if (!row) throw new NotFoundError(NOT_FOUND_MESSAGE);

      await logAudit(
        ctx,
        'membership_plan.update',
        { type: 'membership_plan', id: row.id },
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

/** Archive (active = false) or reactivate a plan; history and subscriptions are kept. */
export async function setPlanActive(
  ctx: BillingActor,
  planId: string,
  active: boolean,
): Promise<MembershipPlan> {
  return updatePlan(ctx, planId, { active });
}
