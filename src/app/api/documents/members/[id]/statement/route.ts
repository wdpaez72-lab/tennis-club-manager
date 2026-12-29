import { apiError } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { renderStatementPdf } from '@/modules/finance/pdf';
import { getMemberStatement } from '@/modules/finance/statements';

export const dynamic = 'force-dynamic';

interface DocumentRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/documents/members/:id/statement - account statement PDF (own scope or staff). */
export async function GET(request: Request, context: DocumentRouteContext): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(request);
    const { id } = await context.params;
    const statement = await getMemberStatement(ctx, id);
    const bytes = await renderStatementPdf({ statement, timeZone: ctx.settings.timezone });
    const name = statement.member.fullName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return new Response(Buffer.from(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'inline; filename="estado-cuenta-' + (name || 'miembro') + '.pdf"',
        'cache-control': 'private, no-store',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
