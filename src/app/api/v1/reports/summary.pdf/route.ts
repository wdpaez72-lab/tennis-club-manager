import { apiError } from '@/lib/api';
import { getDateKeyInTimeZone } from '@/lib/dates';
import {
  getExpensesReport,
  getFinancialSummary,
  getIncomeReport,
  getReceivablesReport,
} from '@/modules/reports/service';
import { renderSummaryReportPdf } from '@/modules/reports/pdf';
import { statementOrganization } from '@/modules/finance/statements';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/reports/summary.pdf?from=&to= - printable financial summary report (finance/admin). */
export async function GET(request: Request): Promise<Response> {
  try {
    const ctx = await resolveOrgContextFromRequest(request);
    const url = new URL(request.url);
    const range = {
      from: url.searchParams.get('from') ?? undefined,
      to: url.searchParams.get('to') ?? undefined,
    };
    const [summary, income, receivables, expenses] = await Promise.all([
      getFinancialSummary(ctx, range),
      getIncomeReport(ctx, range),
      getReceivablesReport(ctx, {}),
      getExpensesReport(ctx, range),
    ]);
    const bytes = await renderSummaryReportPdf({
      organization: statementOrganization(ctx),
      summary,
      income,
      receivables,
      expenses,
      generatedAt: new Date(),
      timeZone: ctx.settings.timezone,
    });
    const today = getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="reporte-financiero-${summary.from}-${summary.to || today}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
