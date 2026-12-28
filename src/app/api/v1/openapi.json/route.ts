import { openApiDocument } from '@/modules/api/openapi';

/** Machine-readable API contract for `/api/v1`. */
export function GET(): Response {
  return Response.json(openApiDocument, {
    headers: { 'cache-control': 'public, max-age=300' },
  });
}
