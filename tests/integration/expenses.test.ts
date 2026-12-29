import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  DELETE as deleteExpenseRoute,
  GET as getExpenseRoute,
  PATCH as updateExpenseRoute,
} from '@/app/api/v1/expenses/[id]/route';
import { GET as listExpensesRoute, POST as createExpenseRoute } from '@/app/api/v1/expenses/route';
import { GET as receiptRoute } from '@/app/api/documents/expenses/[id]/receipt/route';
import { GET as storageRoute } from '@/app/api/storage/[...key]/route';
import { attachments, auditLogs, expenses, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import {
  createExpense,
  deleteExpense,
  getExpense,
  getExpenseAttachmentUrl,
  listExpenses,
  updateExpense,
} from '@/modules/expenses/service';
import type { CreateExpenseInput } from '@/modules/expenses/validation';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { uploadAttachment } from '@/modules/storage/attachments';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
  signInAs,
} from './helpers';

const db = () => getDb();
const BASE = 'http://localhost:3000';
const TZ = 'America/Bogota';
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type TestUser = { id: string; name: string; email: string };

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: `session-expenses-${user.id}` } });
}

async function makeUser(email: string, name: string, role: string): Promise<OrgContext> {
  const user = await createUser({ name, email });
  await assignRole(user.id, (await adminCtx()).organizationId, role);
  return ctxFor({ id: user.id, name: user.name, email: user.email });
}

let adminContext: OrgContext | null = null;
async function adminCtx(): Promise<OrgContext> {
  if (adminContext) return adminContext;
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminContext = await ctxFor({ id: row!.id, name: row!.name, email: row!.email });
  return adminContext;
}

let today: string;
let financeCtx: OrgContext;
let managerCtx: OrgContext;
let frontDeskCtx: OrgContext;
let coachCtx: OrgContext;
let memberCtx: OrgContext;

function baseExpense(overrides: Record<string, unknown> = {}): CreateExpenseInput {
  return {
    category: 'maintenance',
    vendor: 'Ferretería La Cancha',
    description: 'Reparación de la red de la cancha 2',
    amountCents: 500_000,
    expenseDate: today,
    paymentMethod: 'cash',
    reference: 'FAC-001',
    notes: 'Incluye mano de obra',
    ...overrides,
  } as CreateExpenseInput;
}

function apiRequest(
  path: string,
  options: {
    cookie?: string;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

beforeEach(async () => {
  adminContext = null;
  await resetAndSeed();
  today = getDateKeyInTimeZone(new Date(), TZ);
  financeCtx = await makeUser('finance.expenses@club.test', 'Fi Expensas', 'finance');
  managerCtx = await makeUser('manager.expenses@club.test', 'Ge Expensas', 'club_manager');
  frontDeskCtx = await makeUser('frontdesk.expenses@club.test', 'Re Expensas', 'front_desk');
  coachCtx = await makeUser('coach.expenses@club.test', 'Co Expensas', 'coach');
  memberCtx = await makeUser('member.expenses@club.test', 'Mi Expensas', 'member');
});

afterAll(async () => {
  await closeDb();
});

describe('expenses CRUD, permissions and audit', () => {
  it('creates, updates, filters and deletes expenses with an audit trail', async () => {
    const created = await createExpense(financeCtx, baseExpense());
    expect(created).toMatchObject({
      organizationId: financeCtx.organizationId,
      category: 'maintenance',
      vendor: 'Ferretería La Cancha',
      amountCents: 500_000,
      currency: 'COP',
      expenseDate: today,
      paymentMethod: 'cash',
      reference: 'FAC-001',
      notes: 'Incluye mano de obra',
      createdByUserId: financeCtx.user.id,
    });

    const [createAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'expense.create'), eq(auditLogs.entityId, created.id)));
    expect(createAudit).toBeTruthy();
    expect(createAudit?.entityType).toBe('expense');
    expect(createAudit?.organizationId).toBe(financeCtx.organizationId);
    expect(createAudit?.actorUserId).toBe(financeCtx.user.id);
    expect((createAudit?.diff as { after?: { amountCents?: number } }).after?.amountCents).toBe(
      500_000,
    );

    // A second expense for filter/pagination checks.
    const second = await createExpense(
      financeCtx,
      baseExpense({
        category: 'utilities',
        vendor: 'Energía Bogotá',
        description: 'Servicio de energía del mes',
        amountCents: 120_000,
        paymentMethod: 'bank_transfer',
        reference: 'PAGO-ENERGIA',
        notes: null,
        expenseDate: '2026-01-15',
      }),
    );

    const updated = await updateExpense(financeCtx, created.id, {
      amountCents: 550_000,
      vendor: 'Ferretería La Cancha S.A.S',
      notes: null,
    });
    expect(updated.amountCents).toBe(550_000);
    expect(updated.vendor).toBe('Ferretería La Cancha S.A.S');
    expect(updated.notes).toBeNull();
    expect(updated.description).toBe(created.description);

    const [updateAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'expense.update'), eq(auditLogs.entityId, created.id)));
    const diff = updateAudit?.diff as {
      before?: { amountCents?: number };
      after?: { amountCents?: number };
      changedFields?: string[];
    };
    expect(diff.before?.amountCents).toBe(500_000);
    expect(diff.after?.amountCents).toBe(550_000);
    expect(diff.changedFields?.sort()).toEqual(['amountCents', 'notes', 'vendor']);

    // A no-op update does not create another audit entry.
    await updateExpense(financeCtx, created.id, { amountCents: 550_000 });
    expect(
      await db()
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.action, 'expense.update'), eq(auditLogs.entityId, created.id))),
    ).toHaveLength(1);

    // Read access: finance and manager (expenses:view) see the expenses.
    const listed = await listExpenses(financeCtx, {}, { page: 1, pageSize: 20 });
    expect(listed.total).toBe(2);
    expect(listed.items).toHaveLength(2);

    const managerList = await listExpenses(managerCtx, { q: 'energía' });
    expect(managerList.total).toBe(1);
    expect(managerList.items[0]?.id).toBe(second.id);
    expect((await listExpenses(managerCtx, { category: 'maintenance' })).items[0]?.id).toBe(
      created.id,
    );
    expect((await listExpenses(managerCtx, { paymentMethod: 'bank_transfer' })).total).toBe(1);
    expect(
      (await listExpenses(managerCtx, { from: today, to: today, category: 'maintenance' })).total,
    ).toBe(1);
    expect((await listExpenses(managerCtx, { from: '2025-01-01', to: '2025-01-31' })).total).toBe(
      0,
    );
    expect((await listExpenses(managerCtx, { q: '100%' })).total).toBe(0);
    expect((await listExpenses(managerCtx, {}, { page: 2, pageSize: 1 })).page).toBe(2);

    // Manager is read-only.
    await expect(createExpense(managerCtx, baseExpense())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateExpense(managerCtx, created.id, { amountCents: 1 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(deleteExpense(managerCtx, created.id)).rejects.toBeInstanceOf(ForbiddenError);

    // Roles without expenses permissions are rejected everywhere.
    for (const outsider of [frontDeskCtx, coachCtx, memberCtx]) {
      await expect(listExpenses(outsider)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(getExpense(outsider, created.id)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(createExpense(outsider, baseExpense())).rejects.toBeInstanceOf(ForbiddenError);
    }

    // Validation: non-positive amounts, bad dates, unknown fields/enums.
    await expect(createExpense(financeCtx, baseExpense({ amountCents: 0 }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      createExpense(financeCtx, baseExpense({ expenseDate: '2026-02-30' })),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createExpense(financeCtx, baseExpense({ category: 'payroll' })),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      listExpenses(financeCtx, { from: '2026-02-01', to: '2026-01-01' }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Delete removes the row and audits it.
    const deleted = await deleteExpense(financeCtx, created.id);
    expect(deleted.id).toBe(created.id);
    const remaining = await db().select().from(expenses);
    expect(remaining.map((row) => row.id)).toEqual([second.id]);
    const [deleteAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'expense.delete'), eq(auditLogs.entityId, created.id)));
    expect((deleteAudit?.diff as { before?: { amountCents?: number } }).before?.amountCents).toBe(
      550_000,
    );
    await expect(getExpense(financeCtx, created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteExpense(financeCtx, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteExpense(financeCtx, created.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('isolates expenses per organization', async () => {
    const otherOrg = await createOrganization('otro-club', 'Otro Club');
    const [foreign] = await db()
      .insert(expenses)
      .values({
        organizationId: otherOrg.id,
        category: 'other',
        vendor: 'Proveedor ajeno',
        description: 'Gasto de otra organización',
        amountCents: 999_000,
        expenseDate: today,
        paymentMethod: 'cash',
      })
      .returning();
    const own = await createExpense(financeCtx, baseExpense());

    const listed = await listExpenses(financeCtx, {}, {}, db());
    expect(listed.items.map((row) => row.id)).toEqual([own.id]);
    expect(listed.total).toBe(1);
    await expect(getExpense(await adminCtx(), foreign!.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateExpense(financeCtx, foreign!.id, { amountCents: 1 })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteExpense(financeCtx, foreign!.id)).rejects.toBeInstanceOf(NotFoundError);
    // The foreign row is untouched.
    const [stillThere] = await db().select().from(expenses).where(eq(expenses.id, foreign!.id));
    expect(stillThere?.amountCents).toBe(999_000);
  });
});

describe('expense receipts (attachments)', () => {
  it('attaches, exposes and removes receipt files through the signed storage flow', async () => {
    const financeActor = {
      organizationId: financeCtx.organizationId,
      user: { id: financeCtx.user!.id },
    };
    const attachment = await uploadAttachment(financeActor, {
      fileName: 'factura-red.png',
      contentType: 'image/png',
      data: new Uint8Array(PNG_BYTES),
    });

    // Attachments from another organization cannot be linked to this club's expenses.
    const otherOrg = await createOrganization('club-ajeno', 'Club Ajeno');
    const foreignAttachment = await uploadAttachment(
      { organizationId: otherOrg.id, user: { id: financeCtx.user!.id } },
      { fileName: 'ajena.png', contentType: 'image/png', data: new Uint8Array(PNG_BYTES) },
    );
    await expect(
      createExpense(financeCtx, baseExpense({ attachmentId: foreignAttachment.id })),
    ).rejects.toBeInstanceOf(NotFoundError);

    const created = await createExpense(financeCtx, baseExpense({ attachmentId: attachment.id }));
    const detail = await getExpense(managerCtx, created.id);
    expect(detail.attachmentId).toBe(attachment.id);
    expect(detail.attachmentFileName).toBe('factura-red.png');
    expect(detail.createdByName).toBe('Fi Expensas');
    const listed = await listExpenses(managerCtx, {});
    expect(listed.items[0]?.attachmentFileName).toBe('factura-red.png');

    // Signed URL + authenticated document redirect + local storage streaming.
    const signed = await getExpenseAttachmentUrl(managerCtx, created.id);
    expect(signed.fileName).toBe('factura-red.png');
    expect(signed.url).toContain('/api/storage/');
    const cookie = (await signInAs('manager.expenses@club.test', 'TestPass123!')).cookie;
    const redirect = await receiptRoute(
      apiRequest(`/api/documents/expenses/${created.id}/receipt`, { cookie }),
      {
        params: Promise.resolve({ id: created.id }),
      },
    );
    expect(redirect.status).toBe(302);
    const location = redirect.headers.get('location');
    expect(location).toBeTruthy();
    const signedUrl = new URL(location!, BASE);
    const segments = signedUrl.pathname
      .replace(/^\/api\/storage\//, '')
      .split('/')
      .map((segment) => decodeURIComponent(segment));
    const streamed = await storageRoute(new Request(signedUrl), {
      params: Promise.resolve({ key: segments }),
    });
    expect(streamed.status).toBe(200);
    expect(new Uint8Array(await streamed.arrayBuffer())).toEqual(new Uint8Array(PNG_BYTES));

    // Roles without expenses:view cannot obtain the receipt URL.
    await expect(getExpenseAttachmentUrl(frontDeskCtx, created.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const anonymous = await receiptRoute(
      apiRequest(`/api/documents/expenses/${created.id}/receipt`),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(anonymous.status).toBe(401);

    // Replacing the receipt with no attachment clears it; deleting the expense removes the file.
    await updateExpense(financeCtx, created.id, { attachmentId: null });
    expect((await getExpense(financeCtx, created.id)).attachmentId).toBeNull();
    await expect(getExpenseAttachmentUrl(financeCtx, created.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const secondAttachment = await uploadAttachment(financeActor, {
      fileName: 'factura-red-2.png',
      contentType: 'image/png',
      data: new Uint8Array(PNG_BYTES),
    });
    await updateExpense(financeCtx, created.id, { attachmentId: secondAttachment.id });
    expect((await getExpense(financeCtx, created.id)).attachmentFileName).toBe('factura-red-2.png');

    // The replaced attachment row stays until the action explicitly cleans it (not done by the
    // service), but deleting the expense removes the currently linked receipt.
    await deleteExpense(financeCtx, created.id);
    const remainingAttachments = await db()
      .select()
      .from(attachments)
      .where(eq(attachments.id, secondAttachment.id));
    expect(remainingAttachments).toHaveLength(0);
    const original = await db().select().from(attachments).where(eq(attachments.id, attachment.id));
    expect(original).toHaveLength(1);
  });
});

describe('expenses & receipts API', () => {
  it('exposes CRUD endpoints with envelope errors and role checks', async () => {
    const admin = seedAdminCredentials();
    const adminSession = await signInAs(admin.email, admin.password);
    const memberSession = await signInAs('member.expenses@club.test', 'TestPass123!');

    // Unauthenticated requests are rejected.
    expect((await listExpensesRoute(apiRequest('/api/v1/expenses'))).status).toBe(401);
    expect(
      (
        await createExpenseRoute(
          apiRequest('/api/v1/expenses', { method: 'POST', body: baseExpense() }),
        )
      ).status,
    ).toBe(401);

    // Members cannot create expenses.
    const forbidden = await createExpenseRoute(
      apiRequest('/api/v1/expenses', {
        method: 'POST',
        cookie: memberSession.cookie,
        body: baseExpense(),
      }),
    );
    expect(forbidden.status).toBe(403);

    // Admin (all permissions) creates an expense via the API.
    const createdResponse = await createExpenseRoute(
      apiRequest('/api/v1/expenses', {
        method: 'POST',
        cookie: adminSession.cookie,
        body: baseExpense({
          category: 'events',
          vendor: 'Catering "Pista Central"',
          description: 'Refrigerios del torneo interno',
          amountCents: 320_000,
          paymentMethod: 'card',
        }),
      }),
    );
    expect(createdResponse.status).toBe(201);
    const createdBody = (await createdResponse.json()) as {
      data: { expense: { id: string; amountCents: number; category: string } };
    };
    const expenseId = createdBody.data.expense.id;
    expect(createdBody.data.expense).toMatchObject({
      amountCents: 320_000,
      category: 'events',
    });

    // Validation problems return the standard error envelope.
    const invalid = await createExpenseRoute(
      apiRequest('/api/v1/expenses', {
        method: 'POST',
        cookie: adminSession.cookie,
        body: baseExpense({ amountCents: -5, vendor: '' }),
      }),
    );
    expect(invalid.status).toBe(422);
    const invalidBody = (await invalid.json()) as { error: { code: string; details?: unknown } };
    expect(invalidBody.error.code).toBe('VALIDATION_ERROR');
    expect(invalidBody.error.details).toBeTruthy();

    // List + filters + pagination metadata.
    const listed = await listExpensesRoute(
      apiRequest('/api/v1/expenses?category=events&paymentMethod=card&q=catering', {
        cookie: adminSession.cookie,
      }),
    );
    expect(listed.status).toBe(200);
    const listedBody = (await listed.json()) as {
      data: { items: Array<{ id: string; attachmentFileName: string | null }> };
      meta: { total: number; page: number; pageSize: number };
    };
    expect(listedBody.data.items.map((item) => item.id)).toEqual([expenseId]);
    expect(listedBody.meta).toMatchObject({ total: 1, page: 1 });
    expect(
      (
        await listExpensesRoute(
          apiRequest('/api/v1/expenses?from=2026-02-01&to=2026-01-01', {
            cookie: adminSession.cookie,
          }),
        )
      ).status,
    ).toBe(422);
    expect(
      (await listExpensesRoute(apiRequest('/api/v1/expenses', { cookie: memberSession.cookie })))
        .status,
    ).toBe(403);

    // Detail.
    const detail = await getExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, { cookie: adminSession.cookie }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(detail.status).toBe(200);
    expect(
      ((await detail.json()) as { data: { expense: { vendor: string } } }).data.expense.vendor,
    ).toBe('Catering "Pista Central"');

    // Patch.
    const patched = await updateExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, {
        method: 'PATCH',
        cookie: adminSession.cookie,
        body: { amountCents: 350_000, notes: 'Ajuste por asistencia' },
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as {
      data: { expense: { amountCents: number; notes: string } };
    };
    expect(patchedBody.data.expense).toMatchObject({
      amountCents: 350_000,
      notes: 'Ajuste por asistencia',
    });

    // Member patch/delete is forbidden.
    const forbiddenPatch = await updateExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, {
        method: 'PATCH',
        cookie: memberSession.cookie,
        body: { amountCents: 1 },
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(forbiddenPatch.status).toBe(403);
    const forbiddenDelete = await deleteExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, {
        method: 'DELETE',
        cookie: memberSession.cookie,
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(forbiddenDelete.status).toBe(403);

    // Delete then 404.
    const removed = await deleteExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, {
        method: 'DELETE',
        cookie: adminSession.cookie,
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ data: { deleted: true, expenseId } });
    const missing = await getExpenseRoute(
      apiRequest(`/api/v1/expenses/${expenseId}`, { cookie: adminSession.cookie }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(missing.status).toBe(404);
  });
});
