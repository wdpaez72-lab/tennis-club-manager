import { apiError } from '@/lib/api';
import { getExpenseAttachmentUrl } from '@/modules/expenses/service';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface DocumentRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/documents/expenses/:id/receipt - authenticated redirect to a
 * short-lived signed URL for the expense receipt (requires `expenses:view`).
 */
export async function GET(_request: Request, context: DocumentRouteContext): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(_request);
    const { id } = await context.params;
    const signed = await getExpenseAttachmentUrl(ctx, id);
    return new Response(null, {
      status: 302,
      headers: { location: signed.url, 'cache-control': 'private, no-store' },
    });
  } catch (error) {
    return apiError(error);
  }
}
