import { and, asc, desc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  billingRuns,
  charges,
  invoiceLines,
  invoices,
  members,
  membershipPlans,
  organizationSettings,
  organizations,
  subscriptions,
  users,
} from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { PERMISSIONS } from '@/modules/auth/permissions';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { getSubscriptionDiscountRules } from '@/modules/memberships/subscriptions';
import {
  addDaysToDateOnly,
  countDuePeriods,
  daysBetween,
  isExpiredOnDate,
  statusFromOverdueDays,
} from '@/modules/memberships/schedule';
import { calculateDiscountsMinor } from '@/lib/money';
import { createChargeRecord } from './charges';
import {
  createInvoiceRecord,
  DEFAULT_INVOICE_DUE_DAYS,
  markOverdueInvoices,
  todayIn,
  type Invoice,
} from './invoices';
import { lockBillingRun, lockMemberFinance, lockSubscriptionStatus } from './shared';
import { billingRunSchema, type BillingRunInput } from './validation';
import type { BillingRun, BillingRunInvoiceSummary, BillingRunResult } from '@/db/schema';

export type { BillingRun, BillingRunResult };

/**
 * Trusted actor for background jobs (`billing.run`, `subscription.status`).
 * Tenant-scoped by the job's `organizationId`, holds the billing permissions
 * but no user (`user.id = null`) so audit rows record a system action.
 */
export async function buildSystemBillingActor(
  organizationId: string,
  executor: DbExecutor = getDb(),
): Promise<BillingActor> {
  const [row] = await executor
    .select({ organization: organizations, settings: organizationSettings })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!row) throw new Error(`Organización no encontrada: ${organizationId}`);
  const { organization, settings } = row;
  return {
    organizationId: organization.id,
    organization: {
      id: organization.id,
      name: settings.name || organization.name,
      slug: organization.slug,
    },
    settings,
    user: { id: null, name: 'Sistema', email: 'sistema@club.local', locale: settings.locale },
    roles: ['admin'],
    permissions: [...PERMISSIONS],
  };
}

function periodDescription(planName: string, period: 'monthly' | 'annual', scheduled: string) {
  return `Membresía ${planName} (${period === 'annual' ? 'anual' : 'mensual'}) · ${scheduled}`;
}

interface RunBillingOptions {
  trigger: 'manual' | 'scheduled';
  asOfDate?: string;
}

/**
 * Generate invoices for subscriptions due on or before `asOfDate`.
 * - Serialized per organization with a transaction advisory lock; each
 *   subscription is locked `FOR UPDATE`; charges are idempotent via dedupe keys.
 * - Each due period creates a membership charge (plan price minus active
 *   subscription discounts), grouped per member together with the member's
 *   other open charges due on or before the run date into one issued invoice.
 * - Subscriptions with `end_date < asOfDate` expire without invoicing.
 * - The run record (manual or scheduled) is always stored for staff review.
 */
export async function runBillingCore(
  actor: BillingActor,
  options: RunBillingOptions,
): Promise<BillingRun> {
  const asOfDate = options.asOfDate ?? todayIn(actor);
  const parsed = billingRunSchema.safeParse({ asOfDate });
  if (!parsed.success) {
    throw new ValidationError('La fecha de corte no es válida.', [
      { path: 'asOfDate', message: 'La fecha de corte no es válida.' },
    ]);
  }
  const startedAt = new Date();

  try {
    return await getDb().transaction(async (tx) => {
      await lockBillingRun(tx, actor.organizationId);

      const result: BillingRunResult = {
        dueSubscriptions: 0,
        invoicesCreated: [],
        subscriptionsAdvanced: 0,
        subscriptionsExpired: 0,
        skipped: [],
        overdueInvoicesMarked: 0,
      };

      result.overdueInvoicesMarked = await markOverdueInvoices(tx, actor.organizationId, asOfDate);

      const candidateRows = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.organizationId, actor.organizationId),
            inArray(subscriptions.status, ['pending', 'active', 'grace']),
            lte(subscriptions.startDate, asOfDate),
            lte(subscriptions.nextInvoiceDate, asOfDate),
          ),
        )
        .orderBy(
          asc(subscriptions.nextInvoiceDate),
          asc(subscriptions.createdAt),
          asc(subscriptions.id),
        );

      const pendingByMember = new Map<
        string,
        { memberName: string; charges: Array<typeof charges.$inferSelect> }
      >();
      let processedCount = 0;

      for (const candidate of candidateRows) {
        const [subscription] = await tx
          .select()
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.id, candidate.id),
              eq(subscriptions.organizationId, actor.organizationId),
            ),
          )
          .limit(1)
          .for('update');
        if (!subscription) continue;
        if (
          !['pending', 'active', 'grace'].includes(subscription.status) ||
          subscription.startDate > asOfDate ||
          subscription.nextInvoiceDate > asOfDate
        ) {
          continue;
        }

        const [memberRow] = await tx
          .select({ firstName: members.firstName, lastName: members.lastName })
          .from(members)
          .where(
            and(
              eq(members.id, subscription.memberId),
              eq(members.organizationId, actor.organizationId),
            ),
          )
          .limit(1);
        const memberName = memberRow
          ? `${memberRow.firstName} ${memberRow.lastName}`.trim()
          : 'Miembro';
        result.dueSubscriptions += 1;
        processedCount += 1;

        const [plan] = await tx
          .select()
          .from(membershipPlans)
          .where(
            and(
              eq(membershipPlans.id, subscription.planId),
              eq(membershipPlans.organizationId, actor.organizationId),
            ),
          )
          .limit(1);
        if (!plan || !memberRow) {
          result.skipped.push({
            subscriptionId: subscription.id,
            memberName,
            reason: !plan ? 'Plan no encontrado' : 'Miembro no encontrado',
          });
          continue;
        }

        if (isExpiredOnDate(subscription.endDate, asOfDate)) {
          await tx
            .update(subscriptions)
            .set({ status: 'expired', updatedAt: new Date() })
            .where(
              and(
                eq(subscriptions.id, subscription.id),
                eq(subscriptions.organizationId, actor.organizationId),
              ),
            );
          await logAudit(
            actor,
            'subscription.status_change',
            { type: 'subscription', id: subscription.id },
            {
              before: { status: subscription.status },
              after: { status: 'expired', reason: 'end_date_reached', asOfDate },
            },
            tx,
          );
          result.subscriptionsExpired += 1;
          result.skipped.push({
            subscriptionId: subscription.id,
            memberName,
            reason: 'Vigencia finalizada',
          });
          continue;
        }

        const rules = await getSubscriptionDiscountRules(tx, actor.organizationId, subscription.id);
        const { periods, nextDateAfter } = countDuePeriods({
          nextInvoiceDate: subscription.nextInvoiceDate,
          billingDay: subscription.billingDay,
          period: plan.billingPeriod,
          endDate: subscription.endDate,
          asOfDate,
        });

        const newCharges: Array<typeof charges.$inferSelect> = [];
        for (const scheduled of periods) {
          const discount = calculateDiscountsMinor(plan.priceCents, rules);
          const { charge, created } = await createChargeRecord(
            tx,
            { organizationId: actor.organizationId, userId: actor.user.id },
            {
              memberId: subscription.memberId,
              type: 'membership',
              description: periodDescription(plan.name, plan.billingPeriod, scheduled),
              amountCents: plan.priceCents,
              discountCents: discount.discountTotalCents,
              dueDate: scheduled,
              sourceType: 'subscription',
              sourceId: subscription.id,
              dedupeKey: `membership:${subscription.id}:${scheduled}`,
            },
          );
          if (created && charge.status === 'open') newCharges.push(charge);
        }

        const nextStatus =
          subscription.status === 'pending' && periods.length > 0 ? 'active' : subscription.status;
        if (nextDateAfter !== subscription.nextInvoiceDate || nextStatus !== subscription.status) {
          await tx
            .update(subscriptions)
            .set({
              nextInvoiceDate: nextDateAfter,
              status: nextStatus,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(subscriptions.id, subscription.id),
                eq(subscriptions.organizationId, actor.organizationId),
              ),
            );
          result.subscriptionsAdvanced += 1;
        }

        if (newCharges.length > 0) {
          const entry = pendingByMember.get(subscription.memberId) ?? {
            memberName,
            charges: [],
          };
          entry.charges.push(...newCharges);
          pendingByMember.set(subscription.memberId, entry);
        } else if (periods.length > 0) {
          result.skipped.push({
            subscriptionId: subscription.id,
            memberName,
            reason: 'Cargos ya generados',
          });
        }
      }

      // Also invoice members without a due subscription when they have open
      // charges due (e.g. class tuition or booking fees created by Phase 3).
      const chargeMembers = await tx
        .select({
          memberId: charges.memberId,
          firstName: members.firstName,
          lastName: members.lastName,
        })
        .from(charges)
        .innerJoin(
          members,
          and(eq(members.id, charges.memberId), eq(members.organizationId, charges.organizationId)),
        )
        .where(
          and(
            eq(charges.organizationId, actor.organizationId),
            eq(charges.status, 'open'),
            lte(charges.dueDate, asOfDate),
          ),
        )
        .groupBy(charges.memberId, members.firstName, members.lastName);
      for (const row of chargeMembers) {
        if (pendingByMember.has(row.memberId)) continue;
        pendingByMember.set(row.memberId, {
          memberName: `${row.firstName} ${row.lastName}`.trim(),
          charges: [],
        });
      }

      let invoicesCreatedCount = 0;
      let totalBilledCents = 0;

      for (const [memberId, entry] of pendingByMember) {
        await lockMemberFinance(tx, memberId);
        const dueCharges = await tx
          .select()
          .from(charges)
          .where(
            and(
              eq(charges.organizationId, actor.organizationId),
              eq(charges.memberId, memberId),
              eq(charges.status, 'open'),
              lte(charges.dueDate, asOfDate),
            ),
          )
          .orderBy(asc(charges.dueDate), asc(charges.createdAt), asc(charges.id))
          .for('update');
        const chargeIds = dueCharges.map((charge) => charge.id);
        if (chargeIds.length === 0) continue;

        const invoice: Invoice = await createInvoiceRecord(tx, {
          organizationId: actor.organizationId,
          memberId,
          asDraft: false,
          issueDate: asOfDate,
          dueDate: addDaysToDateOnly(asOfDate, DEFAULT_INVOICE_DUE_DAYS),
          today: asOfDate,
          lines: dueCharges.map((charge) => ({
            chargeId: charge.id,
            description: charge.description,
            quantity: 1,
            unitAmountCents: charge.amountCents,
            discountCents: charge.discountCents,
            sourceType: charge.sourceType,
            sourceId: charge.sourceId,
          })),
          chargeIds,
          createdByUserId: actor.user.id,
          actor,
          auditAction: 'invoice.create',
          auditDiff: {
            source: options.trigger === 'manual' ? 'billing_run_manual' : 'billing_run',
          },
        });

        const summary: BillingRunInvoiceSummary = {
          invoiceId: invoice.id,
          number: invoice.number,
          memberId,
          memberName: entry.memberName,
          totalCents: invoice.totalCents,
          balanceCents: invoice.balanceCents,
        };
        result.invoicesCreated.push(summary);
        invoicesCreatedCount += 1;
        totalBilledCents += invoice.totalCents;
      }

      const [run] = await tx
        .insert(billingRuns)
        .values({
          organizationId: actor.organizationId,
          trigger: options.trigger,
          status: 'completed',
          asOfDate,
          startedAt,
          finishedAt: new Date(),
          processedCount,
          invoicesCreatedCount,
          skippedCount: result.skipped.length,
          totalBilledCents,
          result,
          triggeredByUserId: actor.user.id,
        })
        .returning();
      if (!run) throw new Error('No se pudo guardar la ejecución de cobranza.');

      await logAudit(
        actor,
        'billing.run',
        { type: 'billing_run', id: run.id },
        {
          trigger: options.trigger,
          asOfDate,
          dueSubscriptions: result.dueSubscriptions,
          invoicesCreatedCount,
          totalBilledCents,
          overdueInvoicesMarked: result.overdueInvoicesMarked,
        },
        tx,
      );
      return run;
    });
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
    try {
      await getDb()
        .insert(billingRuns)
        .values({
          organizationId: actor.organizationId,
          trigger: options.trigger,
          status: 'failed',
          asOfDate,
          startedAt,
          finishedAt: new Date(),
          errorMessage: message,
          result: {
            dueSubscriptions: 0,
            invoicesCreated: [],
            subscriptionsAdvanced: 0,
            subscriptionsExpired: 0,
            skipped: [],
            overdueInvoicesMarked: 0,
          },
          triggeredByUserId: actor.user.id,
        });
    } catch (recordError) {
      console.error('[billing] No se pudo registrar la ejecución fallida', recordError);
    }
    throw error;
  }
}

/** Manual "Run billing now" (requires `invoices:manage`). */
export async function runBilling(
  ctx: BillingActor,
  input: BillingRunInput = {},
): Promise<BillingRun> {
  requireStaffPermission(ctx, 'invoices:manage');
  const parsed = parseInput(billingRunSchema, input ?? {});
  return runBillingCore(ctx, { trigger: 'manual', asOfDate: parsed.asOfDate });
}

export interface BillingPreviewSubscription {
  subscriptionId: string;
  memberId: string;
  memberName: string;
  planName: string;
  period: 'monthly' | 'annual';
  status: string;
  nextInvoiceDate: string;
  periodsDue: number;
  estimatedCents: number;
  willExpire: boolean;
}

export interface BillingPreview {
  asOfDate: string;
  subscriptions: BillingPreviewSubscription[];
  dueSubscriptions: number;
  estimatedTotalCents: number;
  openChargesDueCount: number;
  overdueInvoicesCount: number;
}

/** Dry-run summary shown on the billing page before running billing. */
export async function getBillingPreview(
  ctx: BillingActor,
  input: { asOfDate?: string } = {},
  executor: DbExecutor = getDb(),
): Promise<BillingPreview> {
  requireStaffPermission(ctx, 'invoices:manage');
  const asOfDate = input.asOfDate ?? todayIn(ctx);

  const rows = await executor
    .select({
      subscription: subscriptions,
      plan: membershipPlans,
      firstName: members.firstName,
      lastName: members.lastName,
    })
    .from(subscriptions)
    .innerJoin(
      membershipPlans,
      and(
        eq(membershipPlans.id, subscriptions.planId),
        eq(membershipPlans.organizationId, subscriptions.organizationId),
      ),
    )
    .innerJoin(
      members,
      and(
        eq(members.id, subscriptions.memberId),
        eq(members.organizationId, subscriptions.organizationId),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        inArray(subscriptions.status, ['pending', 'active', 'grace']),
        lte(subscriptions.startDate, asOfDate),
        lte(subscriptions.nextInvoiceDate, asOfDate),
      ),
    )
    .orderBy(asc(subscriptions.nextInvoiceDate), asc(subscriptions.id));

  const subscriptionsPreview: BillingPreviewSubscription[] = [];
  let estimatedTotalCents = 0;

  for (const row of rows) {
    const { subscription, plan } = row;
    const willExpire = isExpiredOnDate(subscription.endDate, asOfDate);
    const { periods } = countDuePeriods({
      nextInvoiceDate: subscription.nextInvoiceDate,
      billingDay: subscription.billingDay,
      period: plan.billingPeriod,
      endDate: subscription.endDate,
      asOfDate,
    });
    const rules = await getSubscriptionDiscountRules(executor, ctx.organizationId, subscription.id);
    const perPeriod = calculateDiscountsMinor(plan.priceCents, rules).netAmountCents;
    const estimatedCents = willExpire ? 0 : perPeriod * periods.length;
    estimatedTotalCents += estimatedCents;
    subscriptionsPreview.push({
      subscriptionId: subscription.id,
      memberId: subscription.memberId,
      memberName: `${row.firstName} ${row.lastName}`.trim(),
      planName: plan.name,
      period: plan.billingPeriod,
      status: subscription.status,
      nextInvoiceDate: subscription.nextInvoiceDate,
      periodsDue: willExpire ? 0 : periods.length,
      estimatedCents,
      willExpire,
    });
  }

  const [chargesRow] = await executor
    .select({ value: sql<string>`count(*)` })
    .from(charges)
    .where(
      and(
        eq(charges.organizationId, ctx.organizationId),
        eq(charges.status, 'open'),
        lte(charges.dueDate, asOfDate),
      ),
    );
  const openChargesDueCount = Number(chargesRow?.value ?? 0);

  const [overdueRow] = await executor
    .select({ value: sql<string>`count(*)` })
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, ctx.organizationId),
        inArray(invoices.status, ['issued', 'partially_paid']),
        lt(invoices.dueDate, asOfDate),
        sql`${invoices.balanceCents} > 0`,
      ),
    );
  const overdueInvoicesCount = Number(overdueRow?.value ?? 0);

  return {
    asOfDate,
    subscriptions: subscriptionsPreview,
    dueSubscriptions: subscriptionsPreview.length,
    estimatedTotalCents,
    openChargesDueCount,
    overdueInvoicesCount,
  };
}

export interface BillingRunListItem extends BillingRun {
  triggeredByName: string | null;
}

export async function listBillingRuns(
  ctx: BillingActor,
  limit = 20,
  executor: DbExecutor = getDb(),
): Promise<BillingRunListItem[]> {
  requireStaffPermission(ctx, 'invoices:manage');
  const triggeredBy = alias(users, 'billing_run_user');
  const rows = await executor
    .select({ run: billingRuns, triggeredByName: triggeredBy.name })
    .from(billingRuns)
    .leftJoin(triggeredBy, eq(triggeredBy.id, billingRuns.triggeredByUserId))
    .where(eq(billingRuns.organizationId, ctx.organizationId))
    .orderBy(desc(billingRuns.createdAt), desc(billingRuns.id))
    .limit(Math.min(100, Math.max(1, limit)));
  return rows.map((row) => ({ ...row.run, triggeredByName: row.triggeredByName ?? null }));
}

export async function getBillingRun(
  ctx: BillingActor,
  runId: string,
  executor: DbExecutor = getDb(),
): Promise<BillingRun> {
  requireStaffPermission(ctx, 'invoices:manage');
  if (!isUuid(runId)) throw new ValidationError('No se encontró la ejecución de cobranza.');
  const [run] = await executor
    .select()
    .from(billingRuns)
    .where(and(eq(billingRuns.id, runId), eq(billingRuns.organizationId, ctx.organizationId)))
    .limit(1);
  if (!run) throw new ValidationError('No se encontró la ejecución de cobranza.');
  return run;
}

export interface SubscriptionStatusSyncResult {
  asOfDate: string;
  checked: number;
  changed: number;
  active: number;
  grace: number;
  suspended: number;
  expired: number;
  overdueInvoicesMarked: number;
}

/**
 * Derive subscription statuses from overdue invoices:
 * - `end_date` before the run date → `expired`.
 * - Unpaid invoice (issued/partially_paid/overdue) past due: 1..grace days →
 *   `grace`, more than grace days → `suspended`.
 * - No overdue balance → `active` (a never-billed `pending` subscription stays
 *   pending). `cancelled`/`expired` are never changed and nothing is deleted.
 * Grace days come from the plan (fallback: organization `grace_period_days`).
 */
export async function syncSubscriptionStatuses(
  actor: BillingActor,
  options: { asOfDate?: string } = {},
): Promise<SubscriptionStatusSyncResult> {
  const asOfDate = options.asOfDate ?? todayIn(actor);
  return getDb().transaction(async (tx) => {
    await lockSubscriptionStatus(tx, actor.organizationId);
    const overdueInvoicesMarked = await markOverdueInvoices(tx, actor.organizationId, asOfDate);
    const counts: SubscriptionStatusSyncResult = {
      asOfDate,
      checked: 0,
      changed: 0,
      active: 0,
      grace: 0,
      suspended: 0,
      expired: 0,
      overdueInvoicesMarked,
    };

    const rows = await tx
      .select({ subscription: subscriptions, planGraceDays: membershipPlans.gracePeriodDays })
      .from(subscriptions)
      .leftJoin(
        membershipPlans,
        and(
          eq(membershipPlans.id, subscriptions.planId),
          eq(membershipPlans.organizationId, subscriptions.organizationId),
        ),
      )
      .where(
        and(
          eq(subscriptions.organizationId, actor.organizationId),
          inArray(subscriptions.status, ['pending', 'active', 'grace', 'suspended']),
        ),
      )
      .orderBy(asc(subscriptions.id));

    for (const row of rows) {
      const { subscription } = row;
      counts.checked += 1;

      let target: typeof subscription.status;
      if (isExpiredOnDate(subscription.endDate, asOfDate)) {
        target = 'expired';
      } else {
        const [overdue] = await tx
          .select({ earliestDueDate: sql<string | null>`min(${invoices.dueDate})` })
          .from(invoices)
          .innerJoin(
            invoiceLines,
            and(
              eq(invoiceLines.invoiceId, invoices.id),
              eq(invoiceLines.organizationId, invoices.organizationId),
            ),
          )
          .innerJoin(
            charges,
            and(
              eq(charges.id, invoiceLines.chargeId),
              eq(charges.organizationId, invoices.organizationId),
            ),
          )
          .where(
            and(
              eq(invoices.organizationId, actor.organizationId),
              eq(invoices.memberId, subscription.memberId),
              eq(charges.sourceType, 'subscription'),
              eq(charges.sourceId, subscription.id),
              inArray(invoices.status, ['issued', 'partially_paid', 'overdue']),
              lt(invoices.dueDate, asOfDate),
              sql`${invoices.balanceCents} > 0`,
            ),
          );
        const earliest = overdue?.earliestDueDate ?? null;
        if (earliest) {
          const daysPastDue = daysBetween(earliest, asOfDate);
          const graceDays = row.planGraceDays ?? actor.settings.gracePeriodDays ?? 5;
          target = statusFromOverdueDays(daysPastDue, graceDays);
        } else {
          target = subscription.status === 'pending' ? 'pending' : 'active';
        }
      }

      if (target !== subscription.status) {
        await tx
          .update(subscriptions)
          .set({ status: target, updatedAt: new Date() })
          .where(
            and(
              eq(subscriptions.id, subscription.id),
              eq(subscriptions.organizationId, actor.organizationId),
            ),
          );
        await logAudit(
          actor,
          'subscription.status_change',
          { type: 'subscription', id: subscription.id },
          {
            before: { status: subscription.status },
            after: { status: target },
            source: 'subscription_status_job',
            asOfDate,
          },
          tx,
        );
        counts.changed += 1;
      }
      if (target === 'active') counts.active += 1;
      else if (target === 'grace') counts.grace += 1;
      else if (target === 'suspended') counts.suspended += 1;
      else if (target === 'expired') counts.expired += 1;
    }
    return counts;
  });
}

/** Worker handler for `billing.run` jobs (payload `{ asOfDate? }`). */
export async function processBillingJob(
  organizationId: string,
  payload: Record<string, unknown>,
): Promise<BillingRun> {
  const actor = await buildSystemBillingActor(organizationId);
  const asOfDate = typeof payload.asOfDate === 'string' ? payload.asOfDate : undefined;
  return runBillingCore(actor, { trigger: 'scheduled', asOfDate });
}

/** Worker handler for `subscription.status` jobs (payload `{ asOfDate? }`). */
export async function processSubscriptionStatusJob(
  organizationId: string,
  payload: Record<string, unknown>,
): Promise<SubscriptionStatusSyncResult> {
  const actor = await buildSystemBillingActor(organizationId);
  const asOfDate = typeof payload.asOfDate === 'string' ? payload.asOfDate : undefined;
  return syncSubscriptionStatuses(actor, { asOfDate });
}
