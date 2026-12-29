import { apiError } from '@/lib/api';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';
import { renderReceiptPdf } from '@/modules/finance/pdf';
import { getReceiptDocument } from '@/modules/finance/statements';

export const dynamic = 'force-dynamic';

interface DocumentRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/documents/payments/:id/receipt - payment receipt PDF (own scope or staff). */
export async function GET(request: Request, context: DocumentRouteContext): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(request);
    const { id } = await context.params;
    const data = await getReceiptDocument(ctx, id);
    const bytes = await renderReceiptPdf({
      organization: data.organization,
      payment: data.payment,
      timeZone: ctx.settings.timezone,
    });
    const name = data.payment.payment.receiptNumber ?? data.payment.payment.id;
    return new Response(Buffer.from(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'inline; filename="recibo-' + name + '.pdf"',
        'cache-control': 'private, no-store',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
