import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as healthGET } from '@/app/api/health/route';
import { GET as meGET } from '@/app/api/v1/me/route';
import { GET as openapiGET } from '@/app/api/v1/openapi.json/route';
import { GET as authGET, POST as authPOST } from '@/app/api/auth/[...all]/route';
import { closeDb } from '@/lib/db';
import { getAuth } from '@/modules/auth/auth';
import { createUser, resetAndSeed, seedAdminCredentials, signInAs } from './helpers';

const BASE = 'http://localhost:3000';

function requestMe(headers: Record<string, string> = {}) {
  return meGET(new Request(`${BASE}/api/v1/me`, { headers }));
}

beforeAll(async () => {
  await resetAndSeed();
});

afterAll(async () => {
  await closeDb();
});

describe('GET /api/health', () => {
  it('reports the API and database as healthy using the standard envelope', async () => {
    const response = await healthGET(new Request(`${BASE}/api/health`));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);

    const body = await response.json();
    expect(body).toEqual({
      data: {
        status: 'ok',
        database: 'up',
        databaseLatencyMs: expect.any(Number),
        version: expect.any(String),
        timestamp: expect.any(String),
      },
    });
    expect(body.data.databaseLatencyMs).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(body.data.timestamp))).toBe(false);
  });
});

describe('GET /api/v1/me', () => {
  it('rejects anonymous requests with a 401 envelope', async () => {
    const response = await requestMe({ 'x-request-id': 'anon-req' });
    expect(response.status).toBe(401);
    expect(response.headers.get('x-request-id')).toBe('anon-req');
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Debes iniciar sesión para continuar.',
        requestId: 'anon-req',
      },
    });
  });

  it('resolves the session from the httpOnly cookie set at login', async () => {
    const admin = seedAdminCredentials();
    const session = await signInAs(admin.email, admin.password);
    expect(session.cookie).toContain('tennis-club.session_token=');
    expect(session.token.length).toBeGreaterThan(20);

    const response = await requestMe({ cookie: session.cookie, 'x-request-id': 'cookie-req' });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('cookie-req');
    expect(response.headers.get('cache-control')).toBe('no-store');

    const body = await response.json();
    expect(body.data.user).toEqual({
      id: session.userId,
      name: admin.name,
      email: admin.email,
      locale: 'es-CO',
    });
    expect(body.data.roles).toEqual(['admin']);
    expect(body.data.permissions).toEqual(
      expect.arrayContaining(['dashboard:view', 'settings:view', 'settings:manage', 'audit:view']),
    );
    expect(body.data.organization).toMatchObject({
      name: 'Club de Tenis',
      slug: 'default-club',
      settings: {
        locale: 'es-CO',
        currency: 'COP',
        timezone: 'America/Bogota',
        enabledSports: ['tennis'],
      },
    });
    expect(body.data.organization.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('accepts a Bearer session token for future native/mobile clients', async () => {
    const admin = seedAdminCredentials();
    const session = await signInAs(admin.email, admin.password);

    const response = await requestMe({ authorization: `Bearer ${session.token}` });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.user.email).toBe(admin.email);
    expect(body.data.roles).toEqual(['admin']);
    expect(body.data.organization.slug).toBe('default-club');
  });

  it('rejects invalid Bearer tokens and tampered cookies', async () => {
    const badBearer = await requestMe({ authorization: 'Bearer not-a-real-session-token' });
    expect(badBearer.status).toBe(401);
    expect((await badBearer.json()).error.code).toBe('UNAUTHORIZED');

    const badCookie = await requestMe({ cookie: 'tennis-club.session_token=forged.value' });
    expect(badCookie.status).toBe(401);
  });

  it('returns 403 NO_ORGANIZATION_ACCESS for an authenticated user without a role', async () => {
    const user = await createUser({ name: 'Sin Rol', email: 'sin-rol@club.test' });
    const session = await signInAs('sin-rol@club.test', 'TestPass123!');

    const response = await requestMe({ cookie: session.cookie });
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error).toMatchObject({
      code: 'NO_ORGANIZATION_ACCESS',
      message: 'Tu cuenta no tiene un rol asignado en este club. Contacta a la administración.',
    });
    expect(body.error.requestId).toBeTruthy();
    expect(user.id).toBe(session.userId);
  });

  it('stops accepting a session after sign out', async () => {
    const admin = seedAdminCredentials();
    const session = await signInAs(admin.email, admin.password);

    const before = await requestMe({ cookie: session.cookie });
    expect(before.status).toBe(200);

    await getAuth().api.signOut({ headers: new Headers({ cookie: session.cookie }) });

    const after = await requestMe({ cookie: session.cookie });
    expect(after.status).toBe(401);
  });

  it('rejects wrong passwords without creating a session', async () => {
    const admin = seedAdminCredentials();
    await expect(signInAs(admin.email, 'DefinitelyWrong123!')).rejects.toThrow();
  });
});

describe('Better Auth route handler', () => {
  it('exports GET and POST handlers for /api/auth/*', () => {
    expect(typeof authGET).toBe('function');
    expect(typeof authPOST).toBe('function');
  });
});

describe('GET /api/v1/openapi.json', () => {
  it('serves the OpenAPI 3.1 contract with security schemes and documented paths', async () => {
    const response = openapiGET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('public');

    const doc = await response.json();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe('1.0.0');
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/api/health', '/api/v1/me']));
    expect(doc.components.securitySchemes).toHaveProperty('cookieAuth');
    expect(doc.components.securitySchemes).toHaveProperty('bearerAuth');
    expect(doc.paths['/api/v1/me'].get.security).toEqual([{ cookieAuth: [] }, { bearerAuth: [] }]);
  });
});
