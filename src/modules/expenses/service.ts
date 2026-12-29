import { and, asc, count, desc, eq, gte, ilike, lte, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { attachments, expenses, users } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { NotFoundError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import {
  deleteAttachment,
  getAttachment,
  getAttachmentSignedUrl,
} from '@/modules/storage/attachments';
import {
  createExpenseSchema,
  listExpensesQuerySchema,
  updateExpenseSchema,
  type CreateExpenseInput,
  type ListExpensesQuery,
  type UpdateExpenseInput,
} from './validation';

export type Expense = typeof expenses.$inferSelect;

export interface ExpenseListItem extends Expense {
  attachmentFileName: string | null;
  createdByName: string | null;
}

export interface ExpenseListResult {
  items: ExpenseListItem[];
  total: number;
  page: number;
  pageSize: number;
}

const NOT_FOUND = 'No se encontró el gasto solicitado.';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function attachmentActor(ctx: BillingActor) {
  return { organizationId: ctx.organizationId, user: { id: ctx.user.id ?? '' } };
}

async function assertAttachmentExists(
  executor: DbExecutor,
  organizationId: string,
  attachmentId: string | null,
): Promise<void> {
  if (!attachmentId) return;
  await getAttachment(organizationId, attachmentId, executor);
}

/** List expenses with date/category/method/text filters (requires `expenses:view`). */
export async function listExpenses(
  ctx: BillingActor,
  query: Record<string, unknown> = {},
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<ExpenseListResult> {
  requireStaffPermission(ctx, 'expenses:view');
  const parsed: ListExpensesQuery = parseInput(listExpensesQuerySchema, query);
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const createdBy = alias(users, 'expense_created_by');

  const conditions = [eq(expenses.organizationId, ctx.organizationId)];
  if (parsed.from) conditions.push(gte(expenses.expenseDate, parsed.from));
  if (parsed.to) conditions.push(lte(expenses.expenseDate, parsed.to));
  if (parsed.category) conditions.push(eq(expenses.category, parsed.category));
  if (parsed.paymentMethod) conditions.push(eq(expenses.paymentMethod, parsed.paymentMethod));
  if (parsed.q) {
    const term = `%${escapeLike(parsed.q)}%`;
    conditions.push(
      or(
        ilike(expenses.vendor, term),
        ilike(expenses.description, term),
        ilike(expenses.reference, term),
      )!,
    );
  }
  const where = and(...conditions);

  const [totalRow] = await executor.select({ value: count() }).from(expenses).where(where);
  const rows = await executor
    .select({
      expense: expenses,
      attachmentFileName: attachments.fileName,
      createdByName: createdBy.name,
    })
    .from(expenses)
    .leftJoin(
      attachments,
      and(
        eq(attachments.id, expenses.attachmentId),
        eq(attachments.organizationId, expenses.organizationId),
      ),
    )
    .leftJoin(createdBy, eq(createdBy.id, expenses.createdByUserId))
    .where(where)
    .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt), asc(expenses.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: rows.map((row) => ({
      ...row.expense,
      attachmentFileName: row.attachmentFileName ?? null,
      createdByName: row.createdByName ?? null,
    })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

export async function getExpense(
  ctx: BillingActor,
  expenseId: string,
  executor: DbExecutor = getDb(),
): Promise<ExpenseListItem> {
  requireStaffPermission(ctx, 'expenses:view');
  if (!isUuid(expenseId)) throw new NotFoundError(NOT_FOUND);
  const createdBy = alias(users, 'expense_created_by');
  const [row] = await executor
    .select({
      expense: expenses,
      attachmentFileName: attachments.fileName,
      createdByName: createdBy.name,
    })
    .from(expenses)
    .leftJoin(
      attachments,
      and(
        eq(attachments.id, expenses.attachmentId),
        eq(attachments.organizationId, expenses.organizationId),
      ),
    )
    .leftJoin(createdBy, eq(createdBy.id, expenses.createdByUserId))
    .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError(NOT_FOUND);
  return {
    ...row.expense,
    attachmentFileName: row.attachmentFileName ?? null,
    createdByName: row.createdByName ?? null,
  };
}

/** Record an expense (requires `expenses:manage`); audited inside the transaction. */
export async function createExpense(
  ctx: BillingActor,
  input: CreateExpenseInput,
): Promise<Expense> {
  requireStaffPermission(ctx, 'expenses:manage');
  const parsed = parseInput(createExpenseSchema, input);
  return getDb().transaction(async (tx) => {
    await assertAttachmentExists(tx, ctx.organizationId, parsed.attachmentId);
    const [row] = await tx
      .insert(expenses)
      .values({
        organizationId: ctx.organizationId,
        category: parsed.category,
        vendor: parsed.vendor,
        description: parsed.description,
        amountCents: parsed.amountCents,
        currency: ctx.settings.currency || 'COP',
        expenseDate: parsed.expenseDate,
        paymentMethod: parsed.paymentMethod,
        reference: parsed.reference,
        notes: parsed.notes,
        attachmentId: parsed.attachmentId,
        createdByUserId: ctx.user.id,
      })
      .returning();
    if (!row) throw new Error('No se pudo registrar el gasto.');
    await logAudit(
      ctx,
      'expense.create',
      { type: 'expense', id: row.id },
      {
        after: {
          category: row.category,
          vendor: row.vendor,
          description: row.description,
          amountCents: row.amountCents,
          currency: row.currency,
          expenseDate: row.expenseDate,
          paymentMethod: row.paymentMethod,
          reference: row.reference,
          hasAttachment: Boolean(row.attachmentId),
        },
      },
      tx,
    );
    return row;
  });
}

const EDITABLE_FIELDS = [
  'category',
  'vendor',
  'description',
  'amountCents',
  'expenseDate',
  'paymentMethod',
  'reference',
  'notes',
  'attachmentId',
] as const;

/** Update an expense (requires `expenses:manage`); audited with changed fields. */
export async function updateExpense(
  ctx: BillingActor,
  expenseId: string,
  input: UpdateExpenseInput,
): Promise<Expense> {
  requireStaffPermission(ctx, 'expenses:manage');
  const parsed = parseInput(updateExpenseSchema, input);
  if (!isUuid(expenseId)) throw new NotFoundError(NOT_FOUND);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError(NOT_FOUND);
    if (parsed.attachmentId !== undefined) {
      await assertAttachmentExists(tx, ctx.organizationId, parsed.attachmentId);
    }
    const changes: Partial<typeof expenses.$inferInsert> = {};
    const changedFields: string[] = [];
    for (const field of EDITABLE_FIELDS) {
      const value = parsed[field];
      if (value === undefined) continue;
      if ((existing as Record<string, unknown>)[field] !== value) changedFields.push(field);
      (changes as Record<string, unknown>)[field] = value;
    }
    if (changedFields.length === 0) return existing;
    const [row] = await tx
      .update(expenses)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(eq(expenses.id, existing.id), eq(expenses.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError(NOT_FOUND);
    await logAudit(
      ctx,
      'expense.update',
      { type: 'expense', id: row.id },
      { before: existing, after: row, changedFields },
      tx,
    );
    return row;
  });
}

/** Delete an expense (requires `expenses:manage`); its receipt attachment is removed too. */
export async function deleteExpense(ctx: BillingActor, expenseId: string): Promise<Expense> {
  requireStaffPermission(ctx, 'expenses:manage');
  if (!isUuid(expenseId)) throw new NotFoundError(NOT_FOUND);
  const deleted = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, ctx.organizationId)))
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError(NOT_FOUND);
    await tx
      .delete(expenses)
      .where(and(eq(expenses.id, existing.id), eq(expenses.organizationId, ctx.organizationId)));
    await logAudit(
      ctx,
      'expense.delete',
      { type: 'expense', id: existing.id },
      { before: existing },
      tx,
    );
    return existing;
  });
  if (deleted.attachmentId) {
    try {
      await deleteAttachment(attachmentActor(ctx), deleted.attachmentId);
    } catch (error) {
      console.error('[expenses] No se pudo eliminar el comprobante del gasto', error);
    }
  }
  return deleted;
}

/** Time-limited signed URL for an expense receipt (requires `expenses:view`). */
export async function getExpenseAttachmentUrl(
  ctx: BillingActor,
  expenseId: string,
  options: { expiresInSeconds?: number } = {},
): Promise<{ url: string; fileName: string }> {
  const expense = await getExpense(ctx, expenseId);
  if (!expense.attachmentId) throw new NotFoundError('El gasto no tiene comprobante adjunto.');
  const signed = await getAttachmentSignedUrl(
    { organizationId: ctx.organizationId },
    expense.attachmentId,
    { expiresInSeconds: options.expiresInSeconds ?? 900 },
  );
  return { url: signed.url, fileName: signed.attachment.fileName };
}
