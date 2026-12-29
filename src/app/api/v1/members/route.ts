import {
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  withApiHandler,
} from '@/lib/api';
import { createMember, listMembers } from '@/modules/members/service';
import { createMemberSchema } from '@/modules/members/validation';
import { pickSearchParams } from '@/modules/api/query';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

/** GET /api/v1/members — list/search/filter members inside the caller's scope. */
export const GET = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  const query = pickSearchParams(request, ['q', 'status', 'category']);
  const result = await listMembers(ctx, query, pagination);
  return apiSuccess(
    { items: result.items },
    {
      meta: buildPaginationMeta(result.total, result.page, result.pageSize),
      headers: { 'cache-control': 'no-store' },
    },
  );
});

/** POST /api/v1/members — create a member profile (staff with `members:manage`). */
export const POST = withApiHandler(async (request) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const input = await parseJsonBody(request, createMemberSchema);
  const member = await createMember(ctx, input);
  return apiSuccess({ member }, { status: 201 });
});
