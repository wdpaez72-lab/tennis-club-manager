import { ZodError, type ZodType } from 'zod';
import { AppError, ForbiddenError, ValidationError } from '@/lib/errors';
import { reportError } from '@/lib/logger';
import { checkApiRateLimit, isSameOriginMutation } from '@/lib/security';

/**
 * `/api/v1` conventions:
 *   Success: { "data": ..., "meta"?: { ... } }
 *   Error:   { "error": { "code", "message", "details"?, "requestId"? } }
 * Envelopes stay stable so web, future mobile clients and integrations share
 * one contract (see /api/v1/openapi.json).
 */

export interface ApiSuccessBody<T> {
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface PaginationMeta extends Record<string, unknown> {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function apiSuccess<T>(
  data: T,
  init?: { status?: number; meta?: Record<string, unknown>; headers?: HeadersInit },
): Response {
  const body: ApiSuccessBody<T> = init?.meta ? { data, meta: init.meta } : { data };
  return Response.json(body, { status: init?.status ?? 200, headers: init?.headers });
}

function validationDetails(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

function toErrorResponse(
  error: unknown,
  requestId?: string,
): { status: number; body: ApiErrorBody; shouldLog: boolean } {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
          ...(requestId ? { requestId } : {}),
        },
      },
      shouldLog: error.status >= 500,
    };
  }

  if (error instanceof ZodError) {
    return {
      status: 422,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Los datos enviados no son válidos.',
          details: validationDetails(error),
          ...(requestId ? { requestId } : {}),
        },
      },
      shouldLog: false,
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Ocurrió un error inesperado. Intenta de nuevo más tarde.',
        ...(requestId ? { requestId } : {}),
      },
    },
    shouldLog: true,
  };
}

/** Map any thrown value to the standard error envelope (never leaks internals). */
export function apiError(
  error: unknown,
  init?: { requestId?: string; headers?: HeadersInit },
): Response {
  const { status, body, shouldLog } = toErrorResponse(error, init?.requestId);
  if (shouldLog) {
    reportError(error, { msg: 'api.unhandled_error', requestId: init?.requestId, status });
  }
  const headers = new Headers(init?.headers);
  if (init?.requestId) headers.set('x-request-id', init.requestId);
  return Response.json(body, { status, headers });
}

/** Validate arbitrary input against a Zod schema, throwing a typed ValidationError. */
export function parseWithSchema<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(undefined, validationDetails(result.error));
  }
  return result.data;
}

/** Read a JSON object body (path parameters are merged before schema validation). */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = undefined;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON válido.');
  }
  return raw as Record<string, unknown>;
}

/** Parse and validate a JSON request body. */
export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError('El cuerpo de la solicitud debe ser JSON válido.');
  }
  return parseWithSchema(schema, raw);
}

/** Parse `?page=&pageSize=` with sane bounds (invalid values fall back to defaults). */
export function parsePagination(
  searchParams: URLSearchParams,
  options?: { defaultPageSize?: number; maxPageSize?: number },
): { page: number; pageSize: number; limit: number; offset: number } {
  const defaultPageSize = options?.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const maxPageSize = options?.maxPageSize ?? MAX_PAGE_SIZE;

  const rawPage = Number.parseInt(searchParams.get('page') ?? '', 10);
  const rawPageSize = Number.parseInt(searchParams.get('pageSize') ?? '', 10);

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(rawPageSize, maxPageSize)
      : defaultPageSize;

  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

export function buildPaginationMeta(total: number, page: number, pageSize: number): PaginationMeta {
  const safeTotal = Math.max(0, Math.trunc(total));
  const totalPages = pageSize > 0 ? Math.ceil(safeTotal / pageSize) : 0;
  return {
    page,
    pageSize,
    total: safeTotal,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1 && totalPages > 0,
  };
}

/**
 * Wrap a route handler with:
 * - a request id (`x-request-id`, echoed in error envelopes and logs);
 * - CSRF protection for cookie-authenticated mutations (cross-site `Origin`
 *   or `Sec-Fetch-Site: cross-site` → 403 `CSRF_BLOCKED`; Bearer clients pass);
 * - per-IP, per-API-section rate limiting (429 + `Retry-After` when exceeded,
 *   `x-ratelimit-*` headers on every response);
 * - uniform error mapping. Next.js 16 route handlers receive
 *   `(request, context)`; extra context is forwarded when callers pass it.
 */
export function withApiHandler<C = unknown>(
  handler: (request: Request, context: C & { requestId: string }) => Promise<Response>,
): (request: Request, context?: C) => Promise<Response> {
  return async (request, context) => {
    const requestId =
      request.headers.get('x-request-id')?.trim().slice(0, 80) || crypto.randomUUID();
    const url = new URL(request.url);

    if (
      !isSameOriginMutation({ method: request.method, headers: request.headers, url: request.url })
    ) {
      return apiError(
        new ForbiddenError('Origen de la solicitud no permitido.', { code: 'CSRF_BLOCKED' }),
        { requestId },
      );
    }

    const limit = checkApiRateLimit({ pathname: url.pathname, headers: request.headers });
    const limitHeaders: Record<string, string> = {
      'x-request-id': requestId,
      'x-ratelimit-limit': String(limit.limit),
      'x-ratelimit-remaining': String(limit.remaining),
      'x-ratelimit-reset': String(Math.ceil(limit.resetAt / 1000)),
    };
    if (!limit.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
          requestId,
        },
      };
      return Response.json(body, {
        status: 429,
        headers: { ...limitHeaders, 'retry-after': String(retryAfterSeconds) },
      });
    }

    const withLimitHeaders = (response: Response): Response => {
      for (const [key, value] of Object.entries(limitHeaders)) {
        if (!response.headers.has(key)) response.headers.set(key, value);
      }
      return response;
    };

    try {
      const response = await handler(request, { ...(context as C), requestId });
      return withLimitHeaders(response);
    } catch (error) {
      return withLimitHeaders(apiError(error, { requestId }));
    }
  };
}
