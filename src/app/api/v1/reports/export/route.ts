import { apiError, parseWithSchema } from '@/lib/api';
import { csvResponse } from '@/lib/csv';
import {
  buildExpensesCsv,
  buildInvoicesCsv,
  buildPaymentsCsv,
  buildReceivablesCsv,
} from '@/modules/reports/csv';
import { reportExportQuerySchema } from '@/modules/reports/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/export?type=invoices|payments|expenses|receivables&from=&to= - UTF-8 BOM CSV download. */
export async function GET(request: Request): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(request);
    const url = new URL(request.url);
    const query = Object.fromEntries(url.searchParams.entries());
    const parsed = parseWithSchema(reportExportQuerySchema, query);
    const range = { from: parsed.from, to: parsed.to, groupBy: 'month' as const };
    let csv: string;
    let fileName: string;
    if (parsed.type === 'invoices') {
      csv = await buildInvoicesCsv(ctx, range);
      fileName = `facturas_${parsed.from ?? 'inicio'}_${parsed.to ?? 'hoy'}.csv`;
    } else if (parsed.type === 'payments') {
      csv = await buildPaymentsCsv(ctx, range);
      fileName = `pagos_${parsed.from ?? 'inicio'}_${parsed.to ?? 'hoy'}.csv`;
    } else if (parsed.type === 'expenses') {
      csv = await buildExpensesCsv(ctx, range);
      fileName = `gastos_${parsed.from ?? 'inicio'}_${parsed.to ?? 'hoy'}.csv`;
    } else {
      csv = await buildReceivablesCsv(ctx, { asOf: parsed.asOf });
      fileName = `cartera_${parsed.asOf ?? 'hoy'}.csv`;
    }
    return csvResponse(csv, fileName);
  } catch (error) {
    return apiError(error);
  }
}
