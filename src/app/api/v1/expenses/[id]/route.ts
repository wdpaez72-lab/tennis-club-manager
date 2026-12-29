import { apiSuccess, parseJsonBody, withApiHandler } from '@/lib/api';
import { deleteExpense, getExpense, updateExpense } from '@/modules/expenses/service';
import { updateExpenseSchema } from '@/modules/expenses/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface ExpenseRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/expenses/:id - expense detail (requires expenses:view). */
export const GET = withApiHandler<ExpenseRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const expense = await getExpense(ctx, id);
  return apiSuccess({ expense }, { headers: { 'cache-control': 'no-store' } });
});

/** PATCH /api/v1/expenses/:id - update an expense (requires expenses:manage). */
export const PATCH = withApiHandler<ExpenseRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const input = await parseJsonBody(request, updateExpenseSchema);
  const expense = await updateExpense(ctx, id, input);
  return apiSuccess({ expense });
});

/** DELETE /api/v1/expenses/:id - delete an expense and its receipt (requires expenses:manage). */
export const DELETE = withApiHandler<ExpenseRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const expense = await deleteExpense(ctx, id);
  return apiSuccess({ deleted: true, expenseId: expense.id });
});
