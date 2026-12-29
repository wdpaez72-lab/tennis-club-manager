import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET as healthRoute } from '@/app/api/health/route';
import { POST as readAllRoute } from '@/app/api/v1/notifications/read-all/route';
import { GET as unreadCountRoute } from '@/app/api/v1/notifications/unread-count/route';
import { GET as systemStatusRoute } from '@/app/api/v1/system/status/route';
import { POST as webhookPost } from '@/app/api/wompi/webhook/route';
import { jobs, notificationDeliveries, paymentWebhookEvents, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { API_RATE_LIMIT_MAX } from '@/lib/security';
import { resetRateLimit, checkRateLimit } from '@/modules/auth/rate-limit';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { deleteAttachment, uploadAttachment } from '@/modules/storage/attachments';
import { getSystemStatus } from '@/modules/system/service';
import { assignRole, createUser, resetAndSeed, seedAdminCredentials, signInAs } from './helpers';

const db = () => getDb();
const BASE = 'http://localhost:3000';
const PASSWORD = 'TestPass123!';

type TestUser = { id: string; name: string; email: string };

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: `session-hardening-${user.id}` } });
}

let adminCtx: OrgContext;
let financeCtx: OrgContext;

beforeEach(async () => {
  resetRateLimit();
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [adminRow] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await ctxFor({ id: adminRow!.id, name: adminRow!.name, email: adminRow!.email });
  const financeUser = await createUser({
    name: 'Fin Hardening',
    email: 'finance.hardening@club.test',
  });
  await assignRole(financeUser.id, adminCtx.organizationId, 'finance');
  financeCtx = await ctxFor({
    id: financeUser.id,
    name: financeUser.name,
    email: financeUser.email,
  });
});

afterAll(async () => {
  resetRateLimit();
  await closeDb();
});

describe('security hardening: CSRF guard', () => {
  function readAllRequest(headers: Record<string, string>): Request {
    return new Request(`${BASE}/api/v1/notifications/read-all`, { method: 'POST', headers });
  }

  it('rejects cross-site cookie mutations and allows same-origin and bearer clients', async () => {
    const adminSession = await signInAs(
      seedAdminCredentials().email,
      seedAdminCredentials().password,
    );

    // Cross-site Origin with a valid session cookie → blocked before the handler.
    const evil = await readAllRoute(
      readAllRequest({
        cookie: adminSession.cookie,
        origin: 'https://evil.example',
        'x-forwarded-for': '198.51.100.10',
      }),
    );
    expect(evil.status).toBe(403);
    expect(await evil.json()).toMatchObject({ error: { code: 'CSRF_BLOCKED' } });
    expect(evil.headers.get('x-request-id')).toBeTruthy();

    // Sec-Fetch-Site: cross-site alone is enough to block.
    const crossSite = await readAllRoute(
      readAllRequest({
        cookie: adminSession.cookie,
        'sec-fetch-site': 'cross-site',
        'x-forwarded-for': '198.51.100.11',
      }),
    );
    expect(crossSite.status).toBe(403);

    // Same-origin browser request with the cookie succeeds.
    const sameOrigin = await readAllRoute(
      readAllRequest({
        cookie: adminSession.cookie,
        origin: BASE,
        'sec-fetch-site': 'same-origin',
        'x-forwarded-for': '198.51.100.12',
      }),
    );
    expect(sameOrigin.status).toBe(200);
    expect(await sameOrigin.json()).toMatchObject({ data: { updated: 0 } });
    expect(sameOrigin.headers.get('x-ratelimit-limit')).toBe(String(API_RATE_LIMIT_MAX));

    // Requests without Origin (curl/server-to-server) pass CSRF and hit auth.
    const anonymous = await readAllRoute(readAllRequest({ 'x-forwarded-for': '198.51.100.13' }));
    expect(anonymous.status).toBe(401);

    // Bearer-token clients are exempt from the cookie CSRF check.
    const bearer = await readAllRoute(
      readAllRequest({
        authorization: 'Bearer not-a-valid-token',
        origin: 'https://evil.example',
        'x-forwarded-for': '198.51.100.14',
      }),
    );
    expect(bearer.status).toBe(401);
    expect(await bearer.json()).not.toMatchObject({ error: { code: 'CSRF_BLOCKED' } });
  });
});

describe('security hardening: API rate limiting', () => {
  it('returns 429 with Retry-After after the per-IP section quota is exhausted', async () => {
    const ip = '198.51.100.77';
    const request = () =>
      unreadCountRoute(
        new Request(`${BASE}/api/v1/notifications/unread-count`, {
          headers: { 'x-forwarded-for': ip },
        }),
      );
    for (let index = 0; index < API_RATE_LIMIT_MAX; index += 1) {
      const response = await request();
      expect(response.status).toBe(401);
    }
    const limited = await request();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(limited.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(await limited.json()).toMatchObject({
      error: { code: 'RATE_LIMITED', requestId: expect.any(String) },
    });
    // Another API section for the same IP is not affected.
    const health = await healthRoute(
      new Request(`${BASE}/api/health`, { headers: { 'x-forwarded-for': ip } }),
    );
    expect(health.status).toBe(200);
    expect(health.headers.get('x-ratelimit-limit')).toBe(String(API_RATE_LIMIT_MAX));
    resetRateLimit(`api:${ip}:notifications`);
    expect((await request()).status).toBe(401);
  });
});

describe('security hardening: Wompi webhook limits', () => {
  it('rejects oversized bodies with 413 and rate-limited IPs with 429', async () => {
    const oversized = await webhookPost(
      new Request(`${BASE}/api/wompi/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.30' },
        body: JSON.stringify({ event: 'transaction.updated', padding: 'x'.repeat(140 * 1024) }),
      }),
    );
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({ error: 'payload_too_large' });

    // Fill the per-IP webhook bucket, then verify the route short-circuits.
    const ip = '198.51.100.31';
    for (let index = 0; index < 300; index += 1) {
      checkRateLimit(`wompi-webhook:${ip}`, { limit: 300, windowMs: 60_000 });
    }
    const limited = await webhookPost(
      new Request(`${BASE}/api/wompi/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: '{}',
      }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect(await limited.json()).toEqual({ error: 'rate_limited' });
    resetRateLimit(`wompi-webhook:${ip}`);
  });
});

describe('security hardening: attachment signatures', () => {
  const financeActor = () => ({
    organizationId: financeCtx.organizationId,
    user: { id: financeCtx.user.id },
  });

  it('rejects MIME spoofing and accepts files whose bytes match the declared type', async () => {
    const png = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    );

    await expect(
      uploadAttachment(financeActor(), {
        fileName: 'shell.png',
        contentType: 'image/png',
        data: new TextEncoder().encode('<html><script>alert(1)</script>'),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      uploadAttachment(financeActor(), {
        fileName: 'png-as-jpeg.jpg',
        contentType: 'image/jpeg',
        data: png,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      uploadAttachment(financeActor(), {
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
        data: png,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const validPng = await uploadAttachment(financeActor(), {
      fileName: 'foto.png',
      contentType: 'image/png',
      data: png,
    });
    expect(validPng.fileName).toBe('foto.png');
    const pdfBytes = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n',
    );
    const validPdf = await uploadAttachment(financeActor(), {
      fileName: 'comprobante.pdf',
      contentType: 'application/pdf',
      data: pdfBytes,
    });
    expect(validPdf.contentType).toBe('application/pdf');
    await deleteAttachment(financeActor(), validPng.id);
    await deleteAttachment(financeActor(), validPdf.id);
  });
});

describe('operations: health probe and admin system status', () => {
  it('health probe reports database connectivity, latency and rate-limit headers', async () => {
    const response = await healthRoute(
      new Request(`${BASE}/api/health`, { headers: { 'x-forwarded-for': '198.51.100.40' } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as {
      data: { status: string; database: string; databaseLatencyMs: number; timestamp: string };
    };
    expect(body.data).toMatchObject({ status: 'ok', database: 'up' });
    expect(typeof body.data.databaseLatencyMs).toBe('number');
    expect(body.data.databaseLatencyMs).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(body.data.timestamp))).toBe(false);
  });

  it('exposes job queue, delivery, webhook and provider status to admins only', async () => {
    // Seed job rows: queued, completed, and a permanently failed job whose payload must not leak.
    await db()
      .insert(jobs)
      .values([
        {
          organizationId: adminCtx.organizationId,
          type: 'notification.dispatch',
          status: 'queued',
          payload: { deliveryIds: ['a'] },
          runAt: new Date(Date.now() - 5 * 60_000),
        },
        {
          organizationId: adminCtx.organizationId,
          type: 'billing.run',
          status: 'completed',
          payload: {},
          completedAt: new Date(),
        },
        {
          organizationId: adminCtx.organizationId,
          type: 'notification.dispatch',
          status: 'failed',
          attempts: 5,
          maxAttempts: 5,
          lastError: 'ECONNRESET del proveedor',
          payload: { secretLike: 'do-not-expose' },
        },
      ]);
    await db().insert(notificationDeliveries).values({
      organizationId: adminCtx.organizationId,
      channel: 'email',
      recipient: 'ana@club.test',
      templateKey: 'welcome',
      status: 'skipped',
      lastError: 'Correo no configurado.',
      dedupeKey: 'hardening:skipped:1',
    });
    await db()
      .insert(paymentWebhookEvents)
      .values({
        provider: 'wompi',
        eventId: 'hardening-invalid-event',
        payload: { event: 'transaction.updated' },
        signatureValid: false,
        processingResult: 'invalid_signature',
      });

    const status = await getSystemStatus(adminCtx);
    expect(status.jobs).toMatchObject({
      total: 3,
      counts: { queued: 1, running: 0, completed: 1, failed: 1 },
    });
    expect(status.jobs.oldestQueuedAt).toBeInstanceOf(Date);
    expect(status.jobs.recentFailed).toHaveLength(1);
    expect(status.jobs.recentFailed[0]).toMatchObject({
      type: 'notification.dispatch',
      attempts: 5,
      maxAttempts: 5,
      lastError: 'ECONNRESET del proveedor',
    });
    expect(status.jobs.recentFailed[0]).not.toHaveProperty('payload');
    expect(JSON.stringify(status)).not.toContain('do-not-expose');
    expect(status.deliveries.counts.skipped).toBeGreaterThanOrEqual(1);
    expect(status.webhooks).toMatchObject({ last24h: 1, invalidLast24h: 1 });
    expect(status.providers.email.configured).toBe(false);
    expect(status.providers.email.reason).toContain('Correo no configurado');
    expect(status.infrastructure).toEqual({
      storageDriver: getServerEnv().STORAGE_DRIVER,
      paymentGatewayConfigured: false,
    });

    // An invalid Wompi webhook is rejected and reflected in the counters.
    const invalidWebhook = await webhookPost(
      new Request(`${BASE}/api/wompi/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.41' },
        body: JSON.stringify({
          event: 'transaction.updated',
          data: {
            transaction: { id: 'x', status: 'APPROVED', amount_in_cents: 1, currency: 'COP' },
          },
          signature: { properties: [], checksum: 'forged-checksum' },
          timestamp: 1,
        }),
      }),
    );
    expect(invalidWebhook.status).toBe(401);
    const refreshed = await getSystemStatus(adminCtx);
    expect(refreshed.webhooks.last24h).toBe(2);
    expect(refreshed.webhooks.invalidLast24h).toBe(2);

    // Finance (no settings:manage) is forbidden in the service and the API.
    await expect(getSystemStatus(financeCtx)).rejects.toBeInstanceOf(ForbiddenError);

    const adminCreds = seedAdminCredentials();
    const adminCookie = (await signInAs(adminCreds.email, adminCreds.password)).cookie;
    const financeCookie = (await signInAs('finance.hardening@club.test', PASSWORD)).cookie;
    const request = (cookie?: string, ip = '198.51.100.42') =>
      new Request(`${BASE}/api/v1/system/status`, {
        headers: { ...(cookie ? { cookie } : {}), 'x-forwarded-for': ip },
      });
    expect((await systemStatusRoute(request())).status).toBe(401);
    const forbidden = await systemStatusRoute(request(financeCookie, '198.51.100.43'));
    expect(forbidden.status).toBe(403);
    const ok = await systemStatusRoute(request(adminCookie, '198.51.100.44'));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      data: { status: { jobs: { counts: { failed: number } }; webhooks: { last24h: number } } };
    };
    expect(body.data.status.jobs.counts.failed).toBe(1);
    expect(body.data.status.webhooks.last24h).toBe(2);
  });
});
