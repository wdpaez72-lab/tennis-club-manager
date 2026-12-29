import { apiError } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { renderInvoicePdf } from '@/modules/finance/pdf';
import { getInvoiceDocument } from '@/modules/finance/statements';

export const dynamic = 'force-dynamic';

interface DocumentRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/documents/invoices/:id - invoice PDF (same access rules as the invoice). */
export async function GET(request: Request, context: DocumentRouteContext): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(request);
    const { id } = await context.params;
    const data = await getInvoiceDocument(ctx, id);
    const bytes = await renderInvoicePdf({
      organization: data.organization,
      invoice: data.invoice,
      timeZone: ctx.settings.timezone,
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'inline; filename="factura-' + data.invoice.number + '.pdf"',
        'cache-control': 'private, no-store',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
