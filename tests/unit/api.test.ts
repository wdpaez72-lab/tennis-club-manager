import { afterEach, describe, expect, it, vi } from 'vitest';
import { z, ZodError } from 'zod';
import {
  apiError,
  apiSuccess,
  buildPaginationMeta,
  parseJsonBody,
  parsePagination,
  parseWithSchema,
  withApiHandler,
} from '@/lib/api';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '@/lib/errors';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('apiSuccess', () => {
  it('wraps data in the standard envelope', async () => {
    const response = apiSuccess({ id: 'abc' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    await expect(response.json()).resolves.toEqual({ data: { id: 'abc' } });
  });

  it('supports custom status, meta and headers', async () => {
    const response = apiSuccess(
      { id: 'abc' },
      { status: 201, meta: { page: 1 }, headers: { 'x-test': '1' } },
    );
    expect(response.status).toBe(201);
    expect(response.headers.get('x-test')).toBe('1');
    await expect(response.json()).resolves.toEqual({ data: { id: 'abc' }, meta: { page: 1 } });
  });
});

describe('apiError', () => {
  it.each([
    [new UnauthorizedError(), 401, 'UNAUTHORIZED'],
    [new ForbiddenError(), 403, 'FORBIDDEN'],
    [new NotFoundError(), 404, 'NOT_FOUND'],
    [new ConflictError('Ya existe', { field: 'email' }), 409, 'CONFLICT'],
    [
      new ValidationError('Inválido', [{ path: 'name', message: 'Requerido' }]),
      422,
      'VALIDATION_ERROR',
    ],
    [new RateLimitError(), 429, 'RATE_LIMITED'],
    [
      new ServiceUnavailableError('Sin base de datos', { database: 'down' }),
      503,
      'SERVICE_UNAVAILABLE',
    ],
  ])('maps %s to HTTP %i with code %s', async (error, status, code) => {
    const response = apiError(error, { requestId: 'req-1' });
    expect(response.status).toBe(status);
    expect(response.headers.get('x-request-id')).toBe('req-1');
    const body = await response.json();
    expect(body.error).toMatchObject({ code, message: error.message, requestId: 'req-1' });
  });

  it('preserves error details when present', async () => {
    const response = apiError(
      new ForbiddenError(undefined, { details: { permission: 'settings:manage' } }),
    );
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.error.details).toEqual({ permission: 'settings:manage' });
    expect(body.error.requestId).toBeUndefined();
  });

  it('maps ZodError instances to a 422 validation envelope', async () => {
    const schema = z.object({
      email: z.email('Correo inválido'),
      age: z.number().min(18, 'Muy joven'),
    });
    let caught: unknown;
    try {
      schema.parse({ email: 'nope', age: 10 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ZodError);
    const response = apiError(caught);
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toBe('Los datos enviados no son válidos.');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        { path: 'email', message: 'Correo inválido' },
        { path: 'age', message: 'Muy joven' },
      ]),
    );
  });

  it('never leaks internal error details and logs the failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const secret = new Error('password=supersecret connection refused');
    const response = apiError(secret, { requestId: 'req-9' });

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Ocurrió un error inesperado. Intenta de nuevo más tarde.',
      requestId: 'req-9',
    });
    expect(JSON.stringify(body)).not.toContain('supersecret');
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('schema helpers', () => {
  const schema = z.object({ name: z.string().min(2, 'Nombre muy corto') });

  it('parseWithSchema returns parsed data', () => {
    expect(parseWithSchema(schema, { name: 'Ana' })).toEqual({ name: 'Ana' });
  });

  it('parseWithSchema throws a ValidationError with issue details', () => {
    try {
      parseWithSchema(schema, { name: 'A' });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).status).toBe(422);
      expect((error as ValidationError).details).toEqual([
        { path: 'name', message: 'Nombre muy corto' },
      ]);
    }
  });

  it('parseJsonBody parses valid JSON and rejects malformed bodies', async () => {
    const good = new Request('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ana' }),
    });
    await expect(parseJsonBody(good, schema)).resolves.toEqual({ name: 'Ana' });

    const bad = new Request('http://localhost/api/test', { method: 'POST', body: '{not json' });
    await expect(parseJsonBody(bad, schema)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('pagination helpers', () => {
  it('uses sensible defaults when params are missing or invalid', () => {
    expect(parsePagination(new URLSearchParams())).toEqual({
      page: 1,
      pageSize: 20,
      limit: 20,
      offset: 0,
    });
    expect(parsePagination(new URLSearchParams('page=0&pageSize=-5'))).toMatchObject({
      page: 1,
      pageSize: 20,
    });
    expect(parsePagination(new URLSearchParams('page=abc&pageSize=abc'))).toMatchObject({
      page: 1,
      pageSize: 20,
    });
  });

  it('computes limit/offset and caps pageSize', () => {
    expect(parsePagination(new URLSearchParams('page=3&pageSize=50'))).toEqual({
      page: 3,
      pageSize: 50,
      limit: 50,
      offset: 100,
    });
    expect(parsePagination(new URLSearchParams('pageSize=1000'))).toMatchObject({
      page: 1,
      pageSize: 100,
      offset: 0,
    });
    expect(
      parsePagination(new URLSearchParams('pageSize=500'), { maxPageSize: 200 }),
    ).toMatchObject({
      pageSize: 200,
    });
    expect(parsePagination(new URLSearchParams(), { defaultPageSize: 10 })).toMatchObject({
      pageSize: 10,
    });
  });

  it('builds pagination meta including empty result sets', () => {
    expect(buildPaginationMeta(45, 2, 20)).toEqual({
      page: 2,
      pageSize: 20,
      total: 45,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
    expect(buildPaginationMeta(40, 2, 20)).toMatchObject({
      totalPages: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(buildPaginationMeta(0, 1, 20)).toEqual({
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    expect(buildPaginationMeta(-5, 1, 20).total).toBe(0);
  });
});

describe('withApiHandler', () => {
  it('forwards request and context, and echoes or generates a request id', async () => {
    const handler = withApiHandler<{ params: { id: string } }>(async (request, context) => {
      return apiSuccess({ id: context.params.id, requestId: context.requestId });
    });

    const withId = await handler(
      new Request('http://localhost/api/x', { headers: { 'x-request-id': 'given-id' } }),
      { params: { id: '42' } },
    );
    expect(withId.headers.get('x-request-id')).toBe('given-id');
    await expect(withId.json()).resolves.toEqual({ data: { id: '42', requestId: 'given-id' } });

    const generated = await handler(new Request('http://localhost/api/x'), { params: { id: '7' } });
    const generatedId = generated.headers.get('x-request-id');
    expect(generatedId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(generated.json()).resolves.toEqual({ data: { id: '7', requestId: generatedId } });
  });

  it('maps thrown application errors to the standard error envelope', async () => {
    const handler = withApiHandler(async () => {
      throw new UnauthorizedError();
    });
    const response = await handler(
      new Request('http://localhost/api/x', { headers: { 'x-request-id': 'req-2' } }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('x-request-id')).toBe('req-2');
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Debes iniciar sesión para continuar.',
        requestId: 'req-2',
      },
    });
  });

  it('maps unexpected errors to 500 without exposing details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = withApiHandler(async () => {
      throw new Error('database exploded');
    });
    const response = await handler(new Request('http://localhost/api/x'));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('exploded');
    expect(log).toHaveBeenCalledOnce();
  });
});
