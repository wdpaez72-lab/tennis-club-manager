import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import {
  discounts,
  members,
  membershipPlans,
  subscriptionDiscounts,
  subscriptions,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { resolveOwnScopeMemberIds } from '@/modules/finance/shared';
import { hasClubWideMemberScope, type MemberActor } from '@/modules/members/service';
import { createChargeRecord } from '@/modules/finance/charges';
import { requireStaffPermission, type BillingActor } from './access';
import {
  attachDiscountSchema,
  createSubscriptionSchema,
  listSubscriptionsQuerySchema,
  updateSubscriptionSchema,
  type CreateSubscriptionInput,
  type DiscountCategory,
  type DiscountType,
  type ListSubscriptionsQuery,
  type UpdateSubscriptionInput,
} from './validation';

export type Subscription = typeof subscriptions.$inferSelect;
export type MembershipDiscountLink = typeof discounts.$inferSelect;

export interface SubscriptionDiscountView {
  discountId: string;
  name: string;
  type: DiscountType;
  value: number;
  category: DiscountCategory;
  reason: string;
  active: boolean;
  appliedAt: Date;
}

export interface SubscriptionView extends Subscription {
  plan: typeof membershipPlans.$inferSelect | null;
  memberName: string | null;
  discounts: SubscriptionDiscountView[];
}

const NOT_FOUND_MESSAGE = 'No se encontró la suscripción solicitada.';

function notFound(): NotFoundError {
  return new NotFoundError(NOT_FOUND_MESSAGE);
}

/** Hydrate subscriptions with their plan, member name and linked discounts. */
async function hydrateSubscriptions(
  executor: DbExecutor,
  organizationId: string,
  rows: Subscription[],
): Promise<SubscriptionView[]> {
  if (rows.length === 0) return [];
  const planIds = [...new Set(rows.map((row) => row.planId))];
  const memberIds = [...new Set(rows.map((row) => row.memberId))];

  const [plans, memberRows, linkRows] = await Promise.all([
    executor
      .select()
      .from(membershipPlans)
      .where(
        and(
          eq(membershipPlans.organizationId, organizationId),
          inArray(membershipPlans.id, planIds),
        ),
      ),
    executor
      .select({ id: members.id, firstName: members.firstName, lastName: members.lastName })
      .from(members)
      .where(and(eq(members.organizationId, organizationId), inArray(members.id, memberIds))),
    executor
      .select({ link: subscriptionDiscounts, discount: discounts })
      .from(subscriptionDiscounts)
      .innerJoin(
        discounts,
        and(
          eq(discounts.id, subscriptionDiscounts.discountId),
          eq(discounts.organizationId, subscriptionDiscounts.organizationId),
        ),
      )
      .where(
        and(
          eq(subscriptionDiscounts.organizationId, organizationId),
          inArray(
            subscriptionDiscounts.subscriptionId,
            rows.map((row) => row.id),
          ),
        ),
      )
      .orderBy(asc(subscriptionDiscounts.createdAt), asc(subscriptionDiscounts.id)),
  ]);

  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const nameById = new Map(
    memberRows.map((row) => [row.id, `${row.firstName} ${row.lastName}`.trim()]),
  );
  const discountsBySub = new Map<string, SubscriptionDiscountView[]>();
  for (const { link, discount } of linkRows) {
    const list = discountsBySub.get(link.subscriptionId) ?? [];
    list.push({
      discountId: discount.id,
      name: discount.name,
      type: discount.type,
      value: discount.value,
      category: discount.category,
      reason: discount.reason,
      active: discount.active,
      appliedAt: link.createdAt,
    });
    discountsBySub.set(link.subscriptionId, list);
  }

  return rows.map((row) => ({
    ...row,
    plan: planById.get(row.planId) ?? null,
    memberName: nameById.get(row.memberId) ?? null,
    discounts: discountsBySub.get(row.id) ?? [],
  }));
}

/**
 * Active discount rules that apply to a subscription's recurring membership
 * charge, in deterministic application order (link creation, then link id).
 * Archived (`active = false`) discounts are kept on the subscription but no
 * longer discount new charges.
 */
export async function getSubscriptionDiscountRules(
  executor: DbExecutor,
  organizationId: string,
  subscriptionId: string,
): Promise<Array<{ type: DiscountType; value: number }>> {
  const rows = await executor
    .select({ type: discounts.type, value: discounts.value })
    .from(subscriptionDiscounts)
    .innerJoin(
      discounts,
      and(
        eq(discounts.id, subscriptionDiscounts.discountId),
        eq(discounts.organizationId, subscriptionDiscounts.organizationId),
      ),
    )
    .where(
      and(
        eq(subscriptionDiscounts.organizationId, organizationId),
        eq(subscriptionDiscounts.subscriptionId, subscriptionId),
        eq(discounts.active, true),
      ),
    )
    .orderBy(asc(subscriptionDiscounts.createdAt), asc(subscriptionDiscounts.id));
  return rows;
}

async function loadPlanForSubscription(
  executor: DbExecutor,
  organizationId: string,
  planId: string,
  options: { requireActive: boolean },
): Promise<typeof membershipPlans.$inferSelect> {
  const [plan] = await executor
    .select()
    .from(membershipPlans)
    .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.organizationId, organizationId)))
    .limit(1);
  if (!plan || (options.requireActive && !plan.active)) {
    throw new ValidationError('El plan seleccionado no está disponible.', [
      { path: 'planId', message: 'El plan seleccionado no está disponible.' },
    ]);
  }
  return plan;
}

/**
 * Assign a membership plan to a member. The first invoice is scheduled on
 * `start_date`; `billing_day` defaults to the start day of month. A one-time
 * joining fee (when the plan has one) is recorded as an open registration
 * charge with a deterministic dedupe key.
 */
export async function createSubscription(
  ctx: BillingActor,
  input: CreateSubscriptionInput,
): Promise<SubscriptionView> {
  requireStaffPermission(ctx, 'subscriptions:assign');
  const parsed = parseInput(createSubscriptionSchema, input);

  const created = await getDb().transaction(async (tx) => {
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, parsed.memberId), eq(members.organizationId, ctx.organizationId)))
      .limit(1);
    if (!member) {
      throw new ValidationError('El miembro seleccionado no existe.', [
        { path: 'memberId', message: 'El miembro seleccionado no existe.' },
      ]);
    }
    const plan = await loadPlanForSubscription(tx, ctx.organizationId, parsed.planId, {
      requireActive: true,
    });

    const billingDay = parsed.billingDay ?? Number(parsed.startDate.slice(8, 10));
    const nextInvoiceDate = parsed.nextInvoiceDate ?? parsed.startDate;
    const [row] = await tx
      .insert(subscriptions)
      .values({
        organizationId: ctx.organizationId,
        memberId: parsed.memberId,
        planId: plan.id,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        billingDay,
        status: parsed.status ?? 'pending',
        nextInvoiceDate,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear la suscripción.');

    if (plan.joiningFeeCents > 0) {
      await createChargeRecord(
        tx,
        { organizationId: ctx.organizationId, userId: ctx.user.id },
        {
          memberId: row.memberId,
          type: 'registration',
          description: `Inscripción — ${plan.name}`,
          amountCents: plan.joiningFeeCents,
          discountCents: 0,
          dueDate: row.startDate,
          sourceType: 'subscription',
          sourceId: row.id,
          dedupeKey: `subscription-joining:${row.id}`,
        },
      );
    }

    await logAudit(
      ctx,
      'subscription.create',
      { type: 'subscription', id: row.id },
      { after: { ...row, planName: plan.name, planPriceCents: plan.priceCents } },
      tx,
    );
    return row;
  });

  const [view] = await hydrateSubscriptions(getDb(), ctx.organizationId, [created]);
  return view!;
}

export async function getSubscription(
  ctx: BillingActor,
  subscriptionId: string,
  executor: DbExecutor = getDb(),
): Promise<SubscriptionView> {
  if (!ctx.permissions.includes('subscriptions:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'subscriptions:view' },
    });
  }
  if (!isUuid(subscriptionId)) throw notFound();
  const [row] = await executor
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.id, subscriptionId),
        eq(subscriptions.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);
  if (!row) throw notFound();

  if (!hasClubWideMemberScope(ctx as MemberActor)) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(row.memberId)) throw notFound();
  }
  const [view] = await hydrateSubscriptions(executor, ctx.organizationId, [row]);
  return view!;
}

export interface SubscriptionListResult {
  items: SubscriptionView[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * List subscriptions. Club-wide staff with assign/manage/charges-view scope see
 * every subscription; members only see subscriptions for themselves and linked
 * juniors. Staff without either management key (read-only finance is included
 * via `subscriptions:manage`) are treated as club-wide readers too.
 */
export async function listSubscriptions(
  ctx: BillingActor,
  query: Partial<ListSubscriptionsQuery> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<SubscriptionListResult> {
  if (!ctx.permissions.includes('subscriptions:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'subscriptions:view' },
    });
  }
  const parsed = parseInput(listSubscriptionsQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));

  const isStaff = hasClubWideMemberScope(ctx as MemberActor);
  const conditions = [eq(subscriptions.organizationId, ctx.organizationId)];
  if (!isStaff) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (parsed.memberId && !scope.includes(parsed.memberId)) {
      return { items: [], total: 0, page, pageSize };
    }
    if (scope.length === 0) return { items: [], total: 0, page, pageSize };
    conditions.push(inArray(subscriptions.memberId, scope));
  }
  if (parsed.memberId) conditions.push(eq(subscriptions.memberId, parsed.memberId));
  if (parsed.status) conditions.push(eq(subscriptions.status, parsed.status));
  const where = and(...conditions);

  const [totalRow] = await executor.select({ value: count() }).from(subscriptions).where(where);
  const rows = await executor
    .select()
    .from(subscriptions)
    .where(where)
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: await hydrateSubscriptions(executor, ctx.organizationId, rows),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

/** All subscriptions for one member, visible to staff or the member's own scope. */
export async function listMemberSubscriptions(
  ctx: BillingActor,
  memberId: string,
  executor: DbExecutor = getDb(),
): Promise<SubscriptionView[]> {
  if (!ctx.permissions.includes('subscriptions:view')) {
    throw new ForbiddenError('No tienes permisos para realizar esta acción.', {
      code: 'FORBIDDEN',
      details: { permission: 'subscriptions:view' },
    });
  }
  if (!isUuid(memberId)) throw notFound();
  const [member] = await executor
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, ctx.organizationId)))
    .limit(1);
  if (!member) throw notFound();

  if (!hasClubWideMemberScope(ctx as MemberActor)) {
    const scope = await resolveOwnScopeMemberIds(ctx, executor);
    if (!scope.includes(memberId)) throw notFound();
  }

  const rows = await executor
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.memberId, memberId),
      ),
    )
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id));
  return hydrateSubscriptions(executor, ctx.organizationId, rows);
}

const SUBSCRIPTION_EDITABLE_FIELDS = [
  'planId',
  'startDate',
  'endDate',
  'billingDay',
  'status',
  'nextInvoiceDate',
] as const;

/** Edit an existing subscription (requires `subscriptions:manage`). */
export async function updateSubscription(
  ctx: BillingActor,
  subscriptionId: string,
  input: UpdateSubscriptionInput,
): Promise<SubscriptionView> {
  requireStaffPermission(ctx, 'subscriptions:manage');
  const parsed = parseInput(updateSubscriptionSchema, input);
  if (!isUuid(subscriptionId)) throw notFound();

  const updated = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.id, subscriptionId),
          eq(subscriptions.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) throw notFound();

    if (parsed.planId !== undefined && parsed.planId !== existing.planId) {
      await loadPlanForSubscription(tx, ctx.organizationId, parsed.planId, { requireActive: true });
    }

    const merged = { ...existing };
    const changedFields: string[] = [];
    for (const field of SUBSCRIPTION_EDITABLE_FIELDS) {
      const value = parsed[field];
      if (value === undefined) continue;
      if ((existing as Record<string, unknown>)[field] !== value) changedFields.push(field);
      (merged as Record<string, unknown>)[field] = value;
    }
    if (merged.endDate && merged.endDate < merged.startDate) {
      throw new ValidationError('La fecha de fin no puede ser anterior a la fecha de inicio.', [
        {
          path: 'endDate',
          message: 'La fecha de fin no puede ser anterior a la fecha de inicio.',
        },
      ]);
    }
    if (changedFields.length === 0) return existing;

    const [row] = await tx
      .update(subscriptions)
      .set({
        planId: merged.planId,
        startDate: merged.startDate,
        endDate: merged.endDate,
        billingDay: merged.billingDay,
        status: merged.status,
        nextInvoiceDate: merged.nextInvoiceDate,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(subscriptions.id, existing.id),
          eq(subscriptions.organizationId, ctx.organizationId),
        ),
      )
      .returning();
    if (!row) throw notFound();

    await logAudit(
      ctx,
      'subscription.update',
      { type: 'subscription', id: row.id },
      { before: existing, after: row, changedFields },
      tx,
    );
    return row;
  });

  const [view] = await hydrateSubscriptions(getDb(), ctx.organizationId, [updated]);
  return view!;
}

/** Attach an active membership discount to a subscription (requires `discounts:manage`). */
export async function attachDiscount(
  ctx: BillingActor,
  subscriptionId: string,
  input: unknown,
): Promise<SubscriptionView> {
  requireStaffPermission(ctx, 'discounts:manage');
  const parsed = parseInput(attachDiscountSchema, input);
  if (!isUuid(subscriptionId)) throw notFound();

  const updated = await getDb().transaction(async (tx) => {
    const [subscription] = await tx
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.id, subscriptionId),
          eq(subscriptions.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!subscription) throw notFound();

    const [discount] = await tx
      .select()
      .from(discounts)
      .where(
        and(eq(discounts.id, parsed.discountId), eq(discounts.organizationId, ctx.organizationId)),
      )
      .limit(1);
    if (!discount) {
      throw new ValidationError('El descuento seleccionado no existe.', [
        { path: 'discountId', message: 'El descuento seleccionado no existe.' },
      ]);
    }
    if (!discount.active) {
      throw new ValidationError('El descuento seleccionado está archivado.', [
        { path: 'discountId', message: 'El descuento seleccionado está archivado.' },
      ]);
    }
    if (discount.scope !== 'membership_plan') {
      throw new ValidationError(
        'Solo los descuentos de membresía pueden aplicarse a una suscripción.',
        [
          {
            path: 'discountId',
            message: 'Solo los descuentos de membresía pueden aplicarse a una suscripción.',
          },
        ],
      );
    }
    if (discount.planId && discount.planId !== subscription.planId) {
      throw new ValidationError('El descuento no aplica al plan de esta suscripción.', [
        { path: 'discountId', message: 'El descuento no aplica al plan de esta suscripción.' },
      ]);
    }

    const inserted = await tx
      .insert(subscriptionDiscounts)
      .values({
        organizationId: ctx.organizationId,
        subscriptionId: subscription.id,
        discountId: discount.id,
        appliedByUserId: ctx.user.id,
      })
      .onConflictDoNothing({
        target: [subscriptionDiscounts.subscriptionId, subscriptionDiscounts.discountId],
      })
      .returning();
    if (inserted.length === 0) {
      throw new ConflictError('El descuento ya está aplicado a esta suscripción.');
    }

    await logAudit(
      ctx,
      'subscription.discount_attach',
      { type: 'subscription', id: subscription.id },
      {
        discountId: discount.id,
        discountName: discount.name,
        type: discount.type,
        value: discount.value,
      },
      tx,
    );
    return subscription;
  });

  const [view] = await hydrateSubscriptions(getDb(), ctx.organizationId, [updated]);
  return view!;
}

/** Remove a discount link from a subscription (requires `discounts:manage`). */
export async function removeDiscount(
  ctx: BillingActor,
  subscriptionId: string,
  discountId: string,
): Promise<SubscriptionView> {
  requireStaffPermission(ctx, 'discounts:manage');
  if (!isUuid(subscriptionId) || !isUuid(discountId)) throw notFound();

  const subscription = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.id, subscriptionId),
          eq(subscriptions.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) throw notFound();

    const deleted = await tx
      .delete(subscriptionDiscounts)
      .where(
        and(
          eq(subscriptionDiscounts.organizationId, ctx.organizationId),
          eq(subscriptionDiscounts.subscriptionId, subscriptionId),
          eq(subscriptionDiscounts.discountId, discountId),
        ),
      )
      .returning();
    if (deleted.length === 0) {
      throw new NotFoundError('El descuento no está aplicado a esta suscripción.');
    }
    await logAudit(
      ctx,
      'subscription.discount_remove',
      { type: 'subscription', id: subscriptionId },
      { discountId },
      tx,
    );
    return existing;
  });

  const [view] = await hydrateSubscriptions(getDb(), ctx.organizationId, [subscription]);
  return view!;
}

/** Period label helper (Spanish) used in descriptions. */
export function describePlanPeriod(period: 'monthly' | 'annual'): string {
  return period === 'annual' ? 'anual' : 'mensual';
}
