import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditLogs, memberGuardians, members, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import {
  archiveMember,
  canAccessMember,
  createMember,
  getMember,
  getMemberScope,
  linkGuardian,
  listAccessibleMembers,
  listGuardianCandidates,
  listGuardians,
  listGuardedJuniors,
  listMembers,
  unlinkGuardian,
  updateMember,
} from '@/modules/members/service';
import { adultCutoffDate, memberCategory } from '@/modules/members/validation';
import { getDateKeyInTimeZone } from '@/lib/dates';
import {
  getDefaultOrganization,
  buildOrgContext,
  type OrgContext,
} from '@/modules/organizations/context';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
} from './helpers';

const db = () => getDb();

function sessionLike(user: { id: string; name: string; email: string }) {
  return { user, session: { id: 'session-members-test' } };
}

async function ctxFor(user: { id: string; name: string; email: string }): Promise<OrgContext> {
  return buildOrgContext(sessionLike(user));
}

let adminCtx: OrgContext;
let adminUser: { id: string; name: string; email: string };

beforeAll(async () => {
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminUser = { id: row!.id, name: row!.name, email: row!.email };
  adminCtx = await ctxFor(adminUser);
});

afterAll(async () => {
  await closeDb();
});

describe('member service', () => {
  it('creates adult and junior members with derived category, age and audit entries', async () => {
    const adult = await createMember(adminCtx, {
      firstName: 'Laura',
      lastName: 'Restrepo',
      birthDate: '1990-05-15',
      documentType: 'CC',
      documentNumber: '1010101',
      email: 'laura@club.test',
      phone: '+57 300 111 2233',
    });
    expect(adult).toMatchObject({
      organizationId: adminCtx.organizationId,
      firstName: 'Laura',
      lastName: 'Restrepo',
      category: 'adult',
      status: 'active',
      documentNumber: '1010101',
    });
    expect(adult.age).toBeGreaterThanOrEqual(35);

    const junior = await createMember(adminCtx, {
      firstName: 'Mateo',
      lastName: 'Restrepo',
      birthDate: '2015-06-01',
      documentNumber: 'ti-9988',
      medicalNotes: 'Alergia leve al polen',
    });
    expect(junior.category).toBe('junior');
    expect(junior.age).toBeLessThan(18);
    expect(junior.documentNumber).toBe('TI-9988');
    expect(junior.joinedAt).toBe(getDateKeyInTimeZone(new Date(), adminCtx.settings.timezone));
    expect(junior.medicalNotes).toBe('Alergia leve al polen');
    expect(junior.hasMedicalNotes).toBe(true);

    const audits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'member.create'),
        ),
      );
    expect(audits.map((a) => a.entityId)).toEqual(expect.arrayContaining([adult.id, junior.id]));
    const juniorAudit = audits.find((a) => a.entityId === junior.id)!;
    // Restricted medical notes are never copied into the audit trail.
    expect(JSON.stringify(juniorAudit.diff)).not.toContain('Alergia leve al polen');
    expect(juniorAudit.diff).toMatchObject({
      after: { firstName: 'Mateo', hasMedicalNotes: true },
    });
  });

  it('rejects future birth dates and duplicate documents', async () => {
    await expect(
      createMember(adminCtx, {
        firstName: 'Futuro',
        lastName: 'Miembro',
        birthDate: '2099-01-01',
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      createMember(adminCtx, {
        firstName: 'Duplicado',
        lastName: 'Documento',
        birthDate: '1985-01-01',
        documentNumber: '1010101',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    // Same document in another organization is allowed (tenant isolation).
    const otherOrg = await createOrganization('club-docs', 'Club Docs');
    const otherCtx = {
      ...adminCtx,
      organizationId: otherOrg.id,
      organization: { id: otherOrg.id, name: otherOrg.name, slug: otherOrg.slug },
    };
    const otherMember = await createMember(otherCtx, {
      firstName: 'Duplicado',
      lastName: 'Otro Club',
      birthDate: '1985-01-01',
      documentNumber: '1010101',
    });
    expect(otherMember.organizationId).toBe(otherOrg.id);
    await db().delete(members).where(eq(members.organizationId, otherOrg.id));
  });

  it('hides medical notes from roles without members:view_medical while keeping them editable by permitted roles', async () => {
    const frontDeskUser = await createUser({ name: 'Recepcion', email: 'recepcion@club.test' });
    await assignRole(frontDeskUser.id, adminCtx.organizationId, 'front_desk');
    const frontDeskCtx = await ctxFor(frontDeskUser);
    expect(frontDeskCtx.permissions).toContain('members:manage');
    expect(frontDeskCtx.permissions).not.toContain('members:view_medical');

    // Front desk cannot create a member with medical notes.
    await expect(
      createMember(frontDeskCtx, {
        firstName: 'Con',
        lastName: 'Notas',
        birthDate: '1992-02-02',
        medicalNotes: 'Asma',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const junior = await createMember(adminCtx, {
      firstName: 'Sara',
      lastName: 'Medical',
      birthDate: '2014-03-03',
      medicalNotes: 'Usa inhalador',
      notes: 'Nota interna de recepción',
    });

    const seenByFrontDesk = await getMember(frontDeskCtx, junior.id);
    expect(seenByFrontDesk.medicalNotes).toBeUndefined();
    expect(seenByFrontDesk.hasMedicalNotes).toBe(true);
    expect(seenByFrontDesk.notes).toBe('Nota interna de recepción');

    const seenByAdmin = await getMember(adminCtx, junior.id);
    expect(seenByAdmin.medicalNotes).toBe('Usa inhalador');

    await expect(
      updateMember(frontDeskCtx, junior.id, { medicalNotes: 'Otro' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Updating other fields as front desk keeps the existing medical notes.
    const updated = await updateMember(frontDeskCtx, junior.id, { phone: '+57 300 555 0000' });
    expect(updated.phone).toBe('+57 300 555 0000');
    const [row] = await db().select().from(members).where(eq(members.id, junior.id));
    expect(row!.medicalNotes).toBe('Usa inhalador');

    // The member portal never exposes internal notes or medical notes.
    const selfUser = await createUser({ name: 'Sara Portal', email: 'sara.portal@club.test' });
    await assignRole(selfUser.id, adminCtx.organizationId, 'member');
    await db().update(members).set({ userId: selfUser.id }).where(eq(members.id, junior.id));
    const selfCtx = await ctxFor(selfUser);
    const portalView = await getMember(selfCtx, junior.id);
    expect(portalView.medicalNotes).toBeUndefined();
    expect(portalView.notes).toBeUndefined();
    expect(portalView.hasMedicalNotes).toBe(true);
  });

  it('updates a profile with an audit entry and archives without deleting it', async () => {
    const created = await createMember(adminCtx, {
      firstName: 'Carlos',
      lastName: 'Auditable',
      birthDate: '1988-08-08',
      phone: '+57 300 000 0001',
    });

    const updated = await updateMember(adminCtx, created.id, {
      firstName: 'Carlos Andrés',
      phone: '+57 300 000 0002',
      status: 'inactive',
    });
    expect(updated).toMatchObject({
      firstName: 'Carlos Andrés',
      phone: '+57 300 000 0002',
      status: 'inactive',
    });

    const audits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'member.update'),
        ),
      );
    const entry = audits.find((a) => a.entityId === created.id)!;
    expect(entry.actorUserId).toBe(adminUser.id);
    expect(entry.diff).toMatchObject({
      before: { firstName: 'Carlos', phone: '+57 300 000 0001', status: 'active' },
      after: { firstName: 'Carlos Andrés', phone: '+57 300 000 0002', status: 'inactive' },
    });
    expect((entry.diff as { changedFields: string[] }).changedFields).toEqual(
      expect.arrayContaining(['firstName', 'phone', 'status']),
    );

    // No-op updates do not create extra audit rows.
    const before = audits.length;
    await updateMember(adminCtx, created.id, { firstName: 'Carlos Andrés' });
    const after = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'member.update'),
        ),
      );
    expect(after.length).toBe(before);

    // Re-activate then archive via dedicated service.
    await updateMember(adminCtx, created.id, { status: 'active' });
    const archived = await archiveMember(adminCtx, created.id);
    expect(archived.status).toBe('inactive');
    expect(archived.id).toBe(created.id);
    const archiveAudits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'member.archive'),
        ),
      );
    expect(archiveAudits.filter((a) => a.entityId === created.id)).toHaveLength(1);
  });

  it('enforces age-vs-account and guardian rules when changing birth date', async () => {
    const accountUser = await createUser({
      name: 'Adulto Con Cuenta',
      email: 'adulto.cuenta@club.test',
    });
    const adult = await createMember(adminCtx, {
      firstName: 'Adulto',
      lastName: 'Cuenta',
      birthDate: '1995-04-04',
    });
    await db().update(members).set({ userId: accountUser.id }).where(eq(members.id, adult.id));

    await expect(
      updateMember(adminCtx, adult.id, { birthDate: '2015-04-04' }),
    ).rejects.toBeInstanceOf(ValidationError);

    const junior = await createMember(adminCtx, {
      firstName: 'Menor',
      lastName: 'Con Acudiente',
      birthDate: '2016-01-01',
    });
    await linkGuardian(adminCtx, junior.id, {
      guardianEmail: 'pendiente@club.test',
      relationship: 'Madre',
    });
    await expect(
      updateMember(adminCtx, junior.id, { birthDate: '2000-01-01' }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Changing a junior birth date while staying a junior is allowed.
    const shifted = await updateMember(adminCtx, junior.id, { birthDate: '2016-02-02' });
    expect(shifted.birthDate).toBe('2016-02-02');
  });

  it('lists, searches, filters and paginates members', async () => {
    const otherOrg = await createOrganization('club-list', 'Club List');
    const otherCtx = { ...adminCtx, organizationId: otherOrg.id };
    // Make sure previous tests' documents are not needed here: use unique names.
    const a = await createMember(adminCtx, {
      firstName: 'Valentina',
      lastName: 'Búsqueda',
      birthDate: '1993-07-07',
      email: 'valentina.busqueda@club.test',
      documentNumber: 'BUS-001',
    });
    const b = await createMember(adminCtx, {
      firstName: 'Tomás',
      lastName: 'Búsqueda',
      birthDate: '2014-07-07',
      documentNumber: 'BUS-002',
    });
    const foreign = await createMember(otherCtx, {
      firstName: 'Ajeno',
      lastName: 'Búsqueda',
      birthDate: '1993-07-07',
      documentNumber: 'BUS-001',
    });

    const all = await listMembers(adminCtx, { q: 'Búsqueda' }, { page: 1, pageSize: 10 });
    expect(all.total).toBe(2);
    expect(all.items.map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
    expect(all.items.find((m) => m.id === b.id)).toMatchObject({
      category: 'junior',
      hasAccount: false,
    });

    const adults = await listMembers(adminCtx, { q: 'Búsqueda', category: 'adult' });
    expect(adults.items.map((m) => m.id)).toEqual([a.id]);
    const juniors = await listMembers(adminCtx, { q: 'Búsqueda', category: 'junior' });
    expect(juniors.items.map((m) => m.id)).toEqual([b.id]);

    const byEmail = await listMembers(adminCtx, { q: 'valentina.busqueda' });
    expect(byEmail.items.map((m) => m.id)).toEqual([a.id]);
    const byDocument = await listMembers(adminCtx, { q: 'BUS-002' });
    expect(byDocument.items.map((m) => m.id)).toEqual([b.id]);
    // Wildcards in the search term are treated literally.
    const wildcard = await listMembers(adminCtx, { q: '%' });
    expect(wildcard.items).toEqual([]);

    const page1 = await listMembers(adminCtx, { q: 'Búsqueda' }, { page: 1, pageSize: 1 });
    const page2 = await listMembers(adminCtx, { q: 'Búsqueda' }, { page: 2, pageSize: 1 });
    expect(page1.total).toBe(2);
    expect(page1.items).toHaveLength(1);
    expect(page2.items).toHaveLength(1);
    expect(page1.items[0]!.id).not.toBe(page2.items[0]!.id);

    // The other organization only sees its own members.
    const otherList = await listMembers(otherCtx, { q: 'Búsqueda' });
    expect(otherList.items.map((m) => m.id)).toEqual([foreign.id]);

    // Archived members can be filtered by status.
    await archiveMember(adminCtx, b.id);
    const inactive = await listMembers(adminCtx, { q: 'Búsqueda', status: 'inactive' });
    expect(inactive.items.map((m) => m.id)).toEqual([b.id]);
    const active = await listMembers(adminCtx, { q: 'Búsqueda', status: 'active' });
    expect(active.items.map((m) => m.id)).toEqual([a.id]);

    void adultCutoffDate;
    void memberCategory;
  });

  it('isolates members by organization for get, update and archive', async () => {
    const otherOrg = await createOrganization('club-iso', 'Club Iso');
    const otherCtx = { ...adminCtx, organizationId: otherOrg.id };
    const member = await createMember(adminCtx, {
      firstName: 'Solo',
      lastName: 'Club A',
      birthDate: '1991-09-09',
    });

    await expect(getMember(otherCtx, member.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateMember(otherCtx, member.id, { firstName: 'Hackeado' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(archiveMember(otherCtx, member.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getMember(adminCtx, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundError);
    expect(await canAccessMember(otherCtx, member.id)).toBe(false);
    expect(await canAccessMember(adminCtx, member.id)).toBe(true);

    const [row] = await db().select().from(members).where(eq(members.id, member.id));
    expect(row!.firstName).toBe('Solo');
    expect(row!.status).toBe('active');
  });
});

describe('guardian links and access matrix', () => {
  it('enforces guardian rules, pending links and unlink behaviour', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Nicolás',
      lastName: 'Reglas',
      birthDate: '2015-05-05',
    });
    const adult = await createMember(adminCtx, {
      firstName: 'Patricia',
      lastName: 'Reglas',
      birthDate: '1985-05-05',
    });

    // Only juniors can have guardians.
    await expect(
      linkGuardian(adminCtx, adult.id, { guardianEmail: 'x@club.test', relationship: 'Madre' }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Pending guardian by email.
    const pending = await linkGuardian(adminCtx, junior.id, {
      guardianEmail: 'Pendiente@Club.Test',
      relationship: 'Madre',
    });
    expect(pending).toMatchObject({
      guardianEmail: 'pendiente@club.test',
      status: 'pending',
      guardianUserId: null,
    });
    await expect(
      linkGuardian(adminCtx, junior.id, {
        guardianEmail: 'pendiente@club.test',
        relationship: 'Madre',
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Unknown email that matches no account stays pending; unknown user id fails.
    await expect(
      linkGuardian(adminCtx, junior.id, {
        guardianUserId: '00000000-0000-4000-8000-000000000000',
        relationship: 'Padre',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const list = await listGuardians(adminCtx, junior.id);
    expect(list.some((g) => g.id === pending.id && g.status === 'pending')).toBe(true);

    // A junior user account cannot be a guardian.
    const juniorUser = await createUser({
      name: 'Menor Usuario',
      email: 'menor.usuario@club.test',
    });
    await assignRole(juniorUser.id, adminCtx.organizationId, 'member');
    const juniorProfile = await createMember(adminCtx, {
      firstName: 'Menor',
      lastName: 'Usuario',
      birthDate: '2013-03-03',
    });
    await db()
      .update(members)
      .set({ userId: juniorUser.id })
      .where(eq(members.id, juniorProfile.id));
    await expect(
      linkGuardian(adminCtx, junior.id, { guardianUserId: juniorUser.id, relationship: 'Hermano' }),
    ).rejects.toBeInstanceOf(ValidationError);

    // An adult club user can be linked directly.
    const adultUser = await createUser({
      name: 'Acudiente Adulto',
      email: 'acudiente.adulto@club.test',
    });
    await assignRole(adultUser.id, adminCtx.organizationId, 'member');
    const linked = await linkGuardian(adminCtx, junior.id, {
      guardianUserId: adultUser.id,
      relationship: 'Padre',
    });
    expect(linked).toMatchObject({
      guardianUserId: adultUser.id,
      guardianEmail: 'acudiente.adulto@club.test',
      guardianName: 'Acudiente Adulto',
      status: 'linked',
    });

    // Candidates are adult member profiles with an account that are not linked yet.
    const otherAdultUser = await createUser({
      name: 'Otro Adulto',
      email: 'otro.adulto@club.test',
    });
    await assignRole(otherAdultUser.id, adminCtx.organizationId, 'member');
    const otherAdultProfile = await createMember(adminCtx, {
      firstName: 'Otro',
      lastName: 'Adulto',
      birthDate: '1984-04-04',
      email: 'otro.adulto@club.test',
    });
    await db()
      .update(members)
      .set({ userId: otherAdultUser.id })
      .where(eq(members.id, otherAdultProfile.id));
    const candidates = await listGuardianCandidates(adminCtx, junior.id);
    expect(candidates.map((c) => c.userId)).toContain(otherAdultUser.id);
    expect(candidates.map((c) => c.userId)).not.toContain(adultUser.id);
    expect(candidates.map((c) => c.userId)).not.toContain(juniorUser.id);

    // Unlink removes access.
    await unlinkGuardian(adminCtx, junior.id, linked.id);
    const guardianCtx = await ctxFor(adultUser);
    expect(await canAccessMember(guardianCtx, junior.id)).toBe(false);
    await expect(unlinkGuardian(adminCtx, junior.id, linked.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const auditActions = (
      await db()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, adminCtx.organizationId))
    ).map((a) => a.action);
    expect(auditActions).toEqual(expect.arrayContaining(['guardian.link', 'guardian.unlink']));
  });

  it('applies the own/junior/staff/coach access matrix across members and guardians', async () => {
    const [defaultOrg] = [await getDefaultOrganization().then((o) => o.organization)];

    // Family A: adult A + junior JA (guarded by A).
    const userA = await createUser({ name: 'Familia A', email: 'familia.a@club.test' });
    await assignRole(userA.id, defaultOrg.id, 'member');
    const memberA = await createMember(adminCtx, {
      firstName: 'Ana',
      lastName: 'Familia',
      birthDate: '1982-02-02',
      medicalNotes: 'Dato privado A',
      notes: 'Nota interna A',
    });
    await db().update(members).set({ userId: userA.id }).where(eq(members.id, memberA.id));
    const juniorA = await createMember(adminCtx, {
      firstName: 'Andrés',
      lastName: 'Familia',
      birthDate: '2014-04-04',
      medicalNotes: 'Dato privado menor A',
      notes: 'Nota interna menor A',
    });
    const linkA = await linkGuardian(adminCtx, juniorA.id, {
      guardianUserId: userA.id,
      relationship: 'Madre',
    });

    // Family B: adult B + junior JB (guarded by B).
    const userB = await createUser({ name: 'Familia B', email: 'familia.b@club.test' });
    await assignRole(userB.id, defaultOrg.id, 'member');
    const memberB = await createMember(adminCtx, {
      firstName: 'Beatriz',
      lastName: 'Familia',
      birthDate: '1980-02-02',
    });
    await db().update(members).set({ userId: userB.id }).where(eq(members.id, memberB.id));
    const juniorB = await createMember(adminCtx, {
      firstName: 'Bruno',
      lastName: 'Familia',
      birthDate: '2013-03-03',
    });
    await linkGuardian(adminCtx, juniorB.id, { guardianUserId: userB.id, relationship: 'Padre' });

    const ctxA = await ctxFor(userA);
    const ctxB = await ctxFor(userB);

    // Access matrix.
    expect(await canAccessMember(ctxA, memberA.id)).toBe(true);
    expect(await canAccessMember(ctxA, juniorA.id)).toBe(true);
    expect(await canAccessMember(ctxA, memberB.id)).toBe(false);
    expect(await canAccessMember(ctxA, juniorB.id)).toBe(false);
    expect(await canAccessMember(ctxB, memberB.id)).toBe(true);
    expect(await canAccessMember(ctxB, juniorB.id)).toBe(true);
    expect(await canAccessMember(ctxB, memberA.id)).toBe(false);
    expect(await canAccessMember(ctxB, juniorA.id)).toBe(false);
    expect(await canAccessMember(adminCtx, juniorA.id)).toBe(true);
    expect(await canAccessMember(adminCtx, juniorB.id)).toBe(true);

    // getMember works for own scope with redacted fields and hides other families.
    const ownJunior = await getMember(ctxA, juniorA.id);
    expect(ownJunior.medicalNotes).toBeUndefined();
    expect(ownJunior.notes).toBeUndefined();
    await expect(getMember(ctxA, juniorB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getMember(ctxA, memberB.id)).rejects.toBeInstanceOf(NotFoundError);

    // Member cannot edit profiles even inside own scope.
    await expect(updateMember(ctxA, juniorA.id, { phone: '+57 1' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Lists are scoped to own family and include both profiles.
    const listA = await listMembers(ctxA, { q: 'Familia' });
    expect(listA.items.map((m) => m.id).sort()).toEqual([memberA.id, juniorA.id].sort());

    const scopeA = await getMemberScope(ctxA);
    expect(scopeA.self?.id).toBe(memberA.id);
    expect(scopeA.juniors.map((j) => j.member.id)).toEqual([juniorA.id]);

    const accessible = await listAccessibleMembers(ctxA);
    expect(accessible.self).toMatchObject({
      id: memberA.id,
      fullName: 'Ana Familia',
      category: 'adult',
    });
    expect(accessible.juniors).toEqual([
      expect.objectContaining({
        id: juniorA.id,
        fullName: 'Andrés Familia',
        category: 'junior',
        relationship: 'Madre',
      }),
    ]);

    // Guardians list is readable inside scope and blocked outside scope.
    const guardians = await listGuardians(ctxA, juniorA.id);
    expect(guardians.map((g) => g.id)).toEqual([linkA.id]);
    await expect(listGuardians(ctxB, juniorA.id)).rejects.toBeInstanceOf(NotFoundError);

    // Staff views: coaches have members:view but no club-wide scope in Phase 1.
    const coachUser = await createUser({ name: 'Entrenador', email: 'coach.matrix@club.test' });
    await assignRole(coachUser.id, defaultOrg.id, 'coach');
    const coachCtx = await ctxFor(coachUser);
    expect(coachCtx.permissions).toContain('members:view');
    expect(await canAccessMember(coachCtx, juniorA.id)).toBe(false);
    const coachList = await listMembers(coachCtx, { q: 'Familia' });
    expect(coachList.items).toEqual([]);

    // Club-wide staff (front desk) see both families but not medical notes.
    const deskUser = await createUser({ name: 'Recepcion Matriz', email: 'desk.matrix@club.test' });
    await assignRole(deskUser.id, defaultOrg.id, 'front_desk');
    const deskCtx = await ctxFor(deskUser);
    expect(await canAccessMember(deskCtx, juniorB.id)).toBe(true);
    const deskList = await listMembers(deskCtx, { q: 'Familia' });
    expect(deskList.items.map((m) => m.id)).toEqual(
      expect.arrayContaining([memberA.id, juniorA.id, memberB.id, juniorB.id]),
    );
    const deskView = await getMember(deskCtx, juniorA.id);
    expect(deskView.medicalNotes).toBeUndefined();
    const adminView = await getMember(adminCtx, juniorA.id);
    expect(adminView.medicalNotes).toBe('Dato privado menor A');

    // Staff can view a member's linked juniors.
    const guarded = await listGuardedJuniors(adminCtx, userA.id);
    expect(guarded.map((g) => g.member.id)).toEqual([juniorA.id]);
    expect(await listGuardedJuniors(ctxA, userA.id)).toEqual([]);

    // Another organization cannot reach any of these records.
    const otherOrg = await createOrganization('club-matrix', 'Club Matrix');
    const otherCtx = { ...adminCtx, organizationId: otherOrg.id };
    await expect(getMember(otherCtx, juniorA.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listGuardians(otherCtx, juniorA.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await canAccessMember(otherCtx, juniorA.id)).toBe(false);
    const otherScope = await listMembers(otherCtx, { q: 'Familia' });
    expect(otherScope.items).toEqual([]);
    void memberGuardians;
  });
});
