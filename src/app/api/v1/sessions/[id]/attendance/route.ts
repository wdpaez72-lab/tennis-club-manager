import { apiSuccess, parseWithSchema, readJsonObject, withApiHandler } from '@/lib/api';
import { listSessionAttendance, markAttendance } from '@/modules/scheduling/attendance';
import { markAttendanceSchema } from '@/modules/scheduling/validation';
import { resolveOrgContextFromRequest } from '@/modules/organizations/context';

export const dynamic = 'force-dynamic';

interface SessionRouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/sessions/:id/attendance - attendance records of a session. */
export const GET = withApiHandler<SessionRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const items = await listSessionAttendance(ctx, id);
  return apiSuccess({ items }, { headers: { 'cache-control': 'no-store' } });
});

/** POST /api/v1/sessions/:id/attendance - mark or update a member's attendance (coach or classes:manage). */
export const POST = withApiHandler<SessionRouteContext>(async (request, context) => {
  const ctx = await resolveOrgContextFromRequest(request);
  const { id } = await context.params;
  const body = await readJsonObject(request);
  const input = parseWithSchema(markAttendanceSchema, body);
  const record = await markAttendance(ctx, id, input);
  return apiSuccess({ attendance: record });
});
