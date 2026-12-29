import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { createProgram, listPrograms } from '@/modules/scheduling/programs';
import { createProgramSchema } from '@/modules/scheduling/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/programs - list programs (staff club-wide or the coach's own). */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const result = await listPrograms(
    ctx,
    pickSearchParams(request, ['q', 'kind', 'status']),
    pagination,
  );
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/programs - create a program and materialize its sessions (classes:manage). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createProgramSchema);
  const program = await createProgram(ctx, input);
  return apiSuccess({ program }, { status: 201 });
});
