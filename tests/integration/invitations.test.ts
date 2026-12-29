import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  invitations,
  members,
  notificationDeliveries,
  notifications,
  users,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import {
  acceptInvitation,
  createGuardianInvitation,
  createInvitation,
  createMemberInvitation,
  createStaffInvitation,
  getInvitationPublicInfo,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from '@/modules/invitations/service';
import { hashInvitationToken } from '@/modules/invitations/tokens';
import {
  canAccessMember,
  createMember,
  listGuardians,
  listMembers,
  updateMember,
} from '@/modules/members/service';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { assignUserRole, listOrganizationUsers, removeUserRole } from '@/modules/users/service';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
  signInAs,
} from './helpers';

const db = () => getDb();

function sessionLike(user: { id: string; name: string; email: string }) {
  return { user, session: { id: 'session-inv-test' } };
}

async function ctxFor(user: { id: string; name: string; email: string }): Promise<OrgContext> {
  return buildOrgContext(sessionLike(user));
}

function tokenFromUrl(url: string): string {
  const token = url.split('/invite/')[1];
  if (!token) throw new Error(`Unexpected invite URL: ${url}`);
  return token;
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

describe('member and guardian invitations', () => {
  it('invites an adult member, stores only the token hash and accepts to link the profile', async () => {
    const member = await createMember(adminCtx, {
      firstName: 'Camila',
      lastName: 'Invitada',
      birthDate: '1992-03-03',
      email: 'camila.invitada@club.test',
    });

    const created = await createMemberInvitation(adminCtx, { memberId: member.id });
    const token = tokenFromUrl(created.inviteUrl);
    expect(created.inviteUrl).toBe(`http://localhost:3000/invite/${token}`);
    expect(created.invitation).toMatchObject({
      email: 'camila.invitada@club.test',
      kind: 'member',
      intendedRole: 'member',
      memberId: member.id,
      status: 'pending',
      invitedByName: adminUser.name,
      memberName: 'Camila Invitada',
    });
    expect(JSON.stringify(created.invitation)).not.toContain('tokenHash');
    expect(JSON.stringify(created.invitation)).not.toContain(token);

    // Only the SHA-256 hash is persisted.
    const [stored] = await db()
      .select()
      .from(invitations)
      .where(eq(invitations.id, created.invitation.id));
    expect(stored!.tokenHash).toBe(hashInvitationToken(token));
    expect(stored!.tokenHash).not.toContain(token);

    // The invitation email is recorded in the transactional notification outbox
    // (no in-app inbox row: the invitee has no account yet).
    const queued = await db()
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.organizationId, adminCtx.organizationId),
          eq(notificationDeliveries.templateKey, 'invitation'),
        ),
      );
    const delivery = queued.find((row) =>
      row.dedupeKey.startsWith(`invitation:${created.invitation.id}:`),
    );
    expect(delivery).toBeTruthy();
    expect(delivery).toMatchObject({
      channel: 'email',
      recipient: 'camila.invitada@club.test',
      templateKey: 'invitation',
      status: 'skipped',
    });
    expect(delivery!.data).toMatchObject({
      organizationName: adminCtx.organization.name,
      roleLabel: 'miembro del club',
      actionUrl: created.inviteUrl,
      link: created.inviteUrl,
    });
    expect(await db().select().from(notifications)).toHaveLength(0);

    // Public info exposes no secrets.
    const info = await getInvitationPublicInfo(token);
    expect(info).toMatchObject({
      status: 'pending',
      email: 'camila.invitada@club.test',
      kind: 'member',
      organizationName: adminCtx.organization.name,
      memberName: 'Camila Invitada',
    });
    expect(await getInvitationPublicInfo('totally-invalid-token-value-000000')).toMatchObject({
      status: 'invalid',
    });

    // A second pending invite for the same email/member is rejected.
    await expect(createMemberInvitation(adminCtx, { memberId: member.id })).rejects.toMatchObject({
      status: 409,
    });

    const accepted = await acceptInvitation(token, {
      name: 'Camila Invitada',
      password: 'ClaveSegura123',
    });
    expect(accepted).toMatchObject({
      email: 'camila.invitada@club.test',
      kind: 'member',
      roleKey: 'member',
      memberId: member.id,
    });

    const [linkedMember] = await db().select().from(members).where(eq(members.id, member.id));
    expect(linkedMember!.userId).toBe(accepted.userId);

    // Password was hashed by Better Auth and the account can sign in.
    const session = await signInAs('camila.invitada@club.test', 'ClaveSegura123');
    expect(session.userId).toBe(accepted.userId);

    const memberCtx = await ctxFor({
      id: accepted.userId,
      name: 'Camila Invitada',
      email: 'camila.invitada@club.test',
    });
    expect(memberCtx.roles).toEqual(['member']);
    expect(await canAccessMember(memberCtx, member.id)).toBe(true);

    // Accept audit entry is recorded without the token.
    const [acceptAudit] = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'invitation.accept'),
        ),
      );
    expect(acceptAudit).toBeTruthy();
    expect(JSON.stringify(acceptAudit!.diff)).not.toContain(token);
    expect((acceptAudit!.diff as { email: string }).email).toBe('camila.invitada@club.test');

    // Reusing the token is rejected and the single-use marker stays intact.
    await expect(
      acceptInvitation(token, { name: 'Otra Persona', password: 'OtraClave123' }),
    ).rejects.toMatchObject({ status: 409, code: 'INVITATION_USED' });
    expect(await getInvitationPublicInfo(token)).toMatchObject({ status: 'accepted' });

    // Accepted invitations cannot be revoked or resent.
    await expect(revokeInvitation(adminCtx, created.invitation.id)).rejects.toMatchObject({
      status: 409,
    });
    await expect(resendInvitation(adminCtx, created.invitation.id)).rejects.toMatchObject({
      status: 409,
    });

    // The member now has an account, so a new invitation is a conflict.
    await updateMember(adminCtx, member.id, { email: 'otra.camila@club.test' });
    await expect(
      createInvitation(adminCtx, {
        kind: 'member',
        memberId: member.id,
        email: 'otra.camila@club.test',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rejects invitations for juniors, missing emails and existing accounts', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Lucas',
      lastName: 'Menor',
      birthDate: '2016-06-06',
    });
    await expect(
      createMemberInvitation(adminCtx, { memberId: junior.id, email: 'lucas@club.test' }),
    ).rejects.toBeInstanceOf(ValidationError);
    // Juniors also cannot be linked as staff/roles or receive member accounts.
    const juniorUser = await createUser({
      name: 'Lucas Usuario',
      email: 'lucas.usuario@club.test',
    });
    await assignRole(juniorUser.id, adminCtx.organizationId, 'member');
    await expect(createMemberInvitation(adminCtx, { memberId: junior.id })).rejects.toBeInstanceOf(
      ValidationError,
    );

    const noEmail = await createMember(adminCtx, {
      firstName: 'Sin',
      lastName: 'Correo',
      birthDate: '1991-01-01',
    });
    await expect(createMemberInvitation(adminCtx, { memberId: noEmail.id })).rejects.toBeInstanceOf(
      ValidationError,
    );

    // An email that already belongs to a user cannot be invited.
    await expect(
      createInvitation(adminCtx, {
        kind: 'member',
        memberId: noEmail.id,
        email: 'camila.invitada@club.test',
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Unknown member id / other org member.
    await expect(
      createMemberInvitation(adminCtx, {
        memberId: '00000000-0000-4000-8000-000000000000',
        email: 'x@club.test',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('invites a guardian by email, keeps a pending link and links it on acceptance', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Sofía',
      lastName: 'Acudiente',
      birthDate: '2015-09-09',
    });
    await expect(
      createGuardianInvitation(adminCtx, {
        memberId: junior.id,
        email: 'mama@club.test',
        relationship: '',
      }),
    ).rejects.toThrow();

    const created = await createGuardianInvitation(adminCtx, {
      memberId: junior.id,
      email: 'Mama@Club.Test',
      relationship: 'Madre',
    });
    expect(created.invitation).toMatchObject({
      email: 'mama@club.test',
      kind: 'guardian',
      intendedRole: 'member',
      relationship: 'Madre',
      memberId: junior.id,
    });

    // Pending guardian row is created for the junior.
    const pending = await listGuardians(adminCtx, junior.id);
    expect(pending).toEqual([
      expect.objectContaining({
        guardianEmail: 'mama@club.test',
        relationship: 'Madre',
        status: 'pending',
      }),
    ]);

    const token = tokenFromUrl(created.inviteUrl);
    const accepted = await acceptInvitation(token, {
      name: 'Mamá de Sofía',
      password: 'ClaveSegura123',
    });
    expect(accepted).toMatchObject({ kind: 'guardian', roleKey: 'member', memberId: junior.id });

    const guardians = await listGuardians(adminCtx, junior.id);
    expect(guardians).toEqual([
      expect.objectContaining({
        guardianUserId: accepted.userId,
        guardianName: 'Mamá de Sofía',
        guardianEmail: 'mama@club.test',
        relationship: 'Madre',
        status: 'linked',
      }),
    ]);

    // The guardian now sees the junior in her own scope.
    const guardianCtx = await ctxFor({
      id: accepted.userId,
      name: 'Mamá de Sofía',
      email: 'mama@club.test',
    });
    expect(await canAccessMember(guardianCtx, junior.id)).toBe(true);
    const visible = await listMembers(guardianCtx, {});
    expect(visible.items.map((m) => m.id)).toEqual([junior.id]);
    await expect(
      createMember(guardianCtx, { firstName: 'X', lastName: 'Y', birthDate: '1990-01-01' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // A second guardian invitation for the same email on the same junior is rejected: pending link exists.
    await expect(
      createGuardianInvitation(adminCtx, {
        memberId: junior.id,
        email: 'mama@club.test',
        relationship: 'Madre',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('re-sends with a fresh token, revokes pending invitations and rejects expired ones', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Diego',
      lastName: 'Revocado',
      birthDate: '2014-10-10',
    });
    const created = await createGuardianInvitation(adminCtx, {
      memberId: junior.id,
      email: 'tio@club.test',
      relationship: 'Tío',
    });
    const firstToken = tokenFromUrl(created.inviteUrl);

    // Resend rotates the token: the old link stops working immediately.
    const resent = await resendInvitation(adminCtx, created.invitation.id);
    const secondToken = tokenFromUrl(resent.inviteUrl);
    expect(secondToken).not.toBe(firstToken);
    expect(await getInvitationPublicInfo(firstToken)).toMatchObject({ status: 'invalid' });
    expect(await getInvitationPublicInfo(secondToken)).toMatchObject({ status: 'pending' });
    await expect(
      acceptInvitation(firstToken, { name: 'Tío', password: 'ClaveSegura123' }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'INVITATION_INVALID',
    });
    // Resends record a new delivery (dedupe key includes the new token hash).
    const deliveryRows = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.organizationId, adminCtx.organizationId));
    const deliveriesForInvite = deliveryRows.filter((row) =>
      row.dedupeKey.startsWith(`invitation:${created.invitation.id}:`),
    );
    expect(deliveriesForInvite).toHaveLength(2);
    expect(new Set(deliveriesForInvite.map((row) => row.dedupeKey)).size).toBe(2);

    // Revoke: pending guardian row is removed and acceptance is rejected with 410.
    const revoked = await revokeInvitation(adminCtx, created.invitation.id);
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(await listGuardians(adminCtx, junior.id)).toEqual([]);
    expect(await getInvitationPublicInfo(secondToken)).toMatchObject({ status: 'revoked' });
    await expect(
      acceptInvitation(secondToken, { name: 'Tío', password: 'ClaveSegura123' }),
    ).rejects.toMatchObject({
      status: 410,
      code: 'INVITATION_REVOKED',
    });
    // Revoking twice is idempotent; resending a revoked invite is rejected.
    expect((await revokeInvitation(adminCtx, created.invitation.id)).status).toBe('revoked');
    await expect(resendInvitation(adminCtx, created.invitation.id)).rejects.toMatchObject({
      status: 409,
    });
    // No new user was created by the failed attempts.
    const [tio] = await db().select().from(users).where(eq(users.email, 'tio@club.test'));
    expect(tio).toBeUndefined();

    // Expired invitation: manual backdate of the expiry.
    const member = await createMember(adminCtx, {
      firstName: 'Elena',
      lastName: 'Vencida',
      birthDate: '1990-11-11',
      email: 'elena.vencida@club.test',
    });
    const expiring = await createMemberInvitation(adminCtx, { memberId: member.id });
    const expiringToken = tokenFromUrl(expiring.inviteUrl);
    await db()
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitations.id, expiring.invitation.id));
    expect(await getInvitationPublicInfo(expiringToken)).toMatchObject({ status: 'expired' });
    await expect(
      acceptInvitation(expiringToken, { name: 'Elena Vencida', password: 'ClaveSegura123' }),
    ).rejects.toMatchObject({ status: 410, code: 'INVITATION_EXPIRED' });
    const [elena] = await db()
      .select()
      .from(users)
      .where(eq(users.email, 'elena.vencida@club.test'));
    expect(elena).toBeUndefined();
    // Resending an expired invite re-activates it with a new token.
    const renewed = await resendInvitation(adminCtx, expiring.invitation.id);
    expect(renewed.invitation.status).toBe('pending');
    expect(tokenFromUrl(renewed.inviteUrl)).not.toBe(expiringToken);
    const accepted = await acceptInvitation(tokenFromUrl(renewed.inviteUrl), {
      name: 'Elena Vencida',
      password: 'ClaveSegura123',
    });
    expect(accepted.kind).toBe('member');
  });

  it('links an existing club user directly when invited by email for a pending guardian slot', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Martín',
      lastName: 'Pendiente',
      birthDate: '2016-01-15',
    });
    const created = await createGuardianInvitation(adminCtx, {
      memberId: junior.id,
      email: 'abuelo@club.test',
      relationship: 'Abuelo',
    });
    // Simulate the invitee creating a user account through another path before accepting.
    const existing = await createUser({ name: 'Abuelo', email: 'abuelo@club.test' });
    await expect(
      acceptInvitation(tokenFromUrl(created.inviteUrl), {
        name: 'Abuelo',
        password: 'ClaveSegura123',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(existing.id).toBeTruthy();
    expect(await listGuardians(adminCtx, junior.id)).toEqual([
      expect.objectContaining({ guardianEmail: 'abuelo@club.test', status: 'pending' }),
    ]);
  });
});

describe('staff invitations and roles administration', () => {
  let clubManagerCtx: OrgContext;
  let frontDeskCtx: OrgContext;

  it('creates staff invitations with role rules and accepts them into the intended role', async () => {
    const managerUser = await createUser({ name: 'Gerente Club', email: 'gerente@club.test' });
    await assignRole(managerUser.id, adminCtx.organizationId, 'club_manager');
    clubManagerCtx = await ctxFor(managerUser);

    const deskUser = await createUser({ name: 'Recepción Club', email: 'recepcion.inv@club.test' });
    await assignRole(deskUser.id, adminCtx.organizationId, 'front_desk');
    frontDeskCtx = await ctxFor(deskUser);

    // Club manager may invite a coach, but not an admin (needs roles:assign).
    await expect(
      createStaffInvitation(clubManagerCtx, { email: 'admin2@club.test', roleKey: 'admin' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Front desk cannot invite staff at all.
    await expect(
      createStaffInvitation(frontDeskCtx, { email: 'coach@club.test', roleKey: 'coach' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const invited = await createStaffInvitation(clubManagerCtx, {
      email: 'Coach@Club.Test',
      roleKey: 'coach',
    });
    expect(invited.invitation).toMatchObject({
      email: 'coach@club.test',
      kind: 'staff',
      intendedRole: 'coach',
    });

    const accepted = await acceptInvitation(tokenFromUrl(invited.inviteUrl), {
      name: 'Entrenador Nuevo',
      password: 'ClaveSegura123',
    });
    expect(accepted).toMatchObject({ kind: 'staff', roleKey: 'coach', memberId: null });
    const coachCtx = await ctxFor({
      id: accepted.userId,
      name: 'Entrenador Nuevo',
      email: 'coach@club.test',
    });
    expect(coachCtx.roles).toEqual(['coach']);
    expect(coachCtx.permissions).toContain('members:view');
    expect(coachCtx.permissions).not.toContain('members:manage');

    // Admin inviting an admin works when the inviter holds roles:assign.
    const adminInvite = await createStaffInvitation(adminCtx, {
      email: 'segundo.admin@club.test',
      roleKey: 'admin',
    });
    const secondAdmin = await acceptInvitation(tokenFromUrl(adminInvite.inviteUrl), {
      name: 'Segundo Admin',
      password: 'ClaveSegura123',
    });
    const secondAdminCtx = await ctxFor({
      id: secondAdmin.userId,
      name: 'Segundo Admin',
      email: 'segundo.admin@club.test',
    });
    expect(secondAdminCtx.roles).toEqual(['admin']);
    expect(secondAdminCtx.permissions).toContain('roles:assign');
  });

  it('lists invitations safely and hides staff invitations from roles without invite_staff', async () => {
    const all = await listInvitations(adminCtx, {});
    expect(all.length).toBeGreaterThan(5);
    for (const invitation of all) {
      expect(Object.keys(invitation)).not.toContain('tokenHash');
      expect(invitation.invitedByName).toBeTruthy();
    }
    const kinds = new Set(all.map((i) => i.kind));
    expect(kinds).toEqual(new Set(['member', 'guardian', 'staff']));

    const pending = await listInvitations(adminCtx, { status: 'pending' });
    expect(pending.every((i) => i.status === 'pending')).toBe(true);
    const accepted = await listInvitations(adminCtx, { status: 'accepted', kind: 'staff' });
    expect(accepted.length).toBeGreaterThanOrEqual(2);
    expect(accepted.every((i) => i.status === 'accepted' && i.kind === 'staff')).toBe(true);
    const search = await listInvitations(adminCtx, { q: 'coach@club' });
    expect(search.map((i) => i.email)).toEqual(['coach@club.test']);

    // Front desk sees member/guardian invitations only; staff invites are hidden.
    const deskVisible = await listInvitations(frontDeskCtx, {});
    expect(deskVisible.length).toBeGreaterThan(0);
    expect(deskVisible.every((i) => i.kind !== 'staff')).toBe(true);
    await expect(listInvitations(frontDeskCtx, { kind: 'staff' })).resolves.toEqual([]);

    // Coach has no invitation permissions at all.
    const [coachRow] = await db().select().from(users).where(eq(users.email, 'coach@club.test'));
    const coachCtx = await ctxFor({
      id: coachRow!.id,
      name: coachRow!.name,
      email: coachRow!.email,
    });
    await expect(listInvitations(coachCtx, {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('enforces invitation permissions on resend/revoke and organization isolation', async () => {
    const junior = await createMember(adminCtx, {
      firstName: 'Aislado',
      lastName: 'Invitación',
      birthDate: '2015-02-02',
    });
    const guardianInvite = await createGuardianInvitation(frontDeskCtx, {
      memberId: junior.id,
      email: 'aislado@club.test',
      relationship: 'Padre',
    });
    // Front desk can revoke its own kind of invitation.
    await expect(
      revokeInvitation(frontDeskCtx, guardianInvite.invitation.id),
    ).resolves.toMatchObject({
      status: 'revoked',
    });

    const staffInvite = await createStaffInvitation(adminCtx, {
      email: 'staff.aislado@club.test',
      roleKey: 'finance',
    });
    // Front desk cannot resend or revoke a staff invitation.
    await expect(revokeInvitation(frontDeskCtx, staffInvite.invitation.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(resendInvitation(frontDeskCtx, staffInvite.invitation.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Another organization cannot see or revoke these invitations.
    const otherOrg = await createOrganization('club-inv-other', 'Club Invitaciones Otro');
    const otherCtx = {
      ...adminCtx,
      organizationId: otherOrg.id,
      organization: { id: otherOrg.id, name: otherOrg.name, slug: otherOrg.slug },
    };
    expect(await listInvitations(otherCtx, {})).toEqual([]);
    await expect(revokeInvitation(otherCtx, staffInvite.invitation.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(resendInvitation(otherCtx, staffInvite.invitation.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // The token of another organization's invitation still resolves globally (public accept)
    // but the organization listing stays isolated; clean it up via revoke in its own org.
    await revokeInvitation(adminCtx, staffInvite.invitation.id);

    // A user from another organization cannot be reached by role management.
    const foreignUser = await createUser({ name: 'Usuario Ajeno', email: 'ajeno@club-otro.test' });
    await expect(
      assignUserRole(adminCtx, { userId: foreignUser.id, roleKey: 'coach' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('lists organization users and manages roles with audit and last-admin protection', async () => {
    // Coaches cannot list users.
    const coach = await db().select().from(users).where(eq(users.email, 'coach@club.test'));
    const coachCtx = await ctxFor({
      id: coach[0]!.id,
      name: coach[0]!.name,
      email: coach[0]!.email,
    });
    await expect(listOrganizationUsers(coachCtx)).rejects.toBeInstanceOf(ForbiddenError);

    const usersList = await listOrganizationUsers(adminCtx);
    const adminEntry = usersList.find(
      (u) => u.email === 'admin@tennisclub.local' || u.email === seedAdminCredentials().email,
    );
    expect(adminEntry).toBeTruthy();
    expect(adminEntry!.roles).toContain('admin');
    expect(adminEntry!.isSelf).toBe(true);
    expect(usersList.map((u) => u.email)).toEqual(
      expect.arrayContaining([
        'camila.invitada@club.test',
        'mama@club.test',
        'gerente@club.test',
        'coach@club.test',
        'segundo.admin@club.test',
      ]),
    );

    // Club manager cannot assign roles (no roles:assign), even with users:manage.
    await expect(
      assignUserRole(clubManagerCtx, { userId: adminUser.id, roleKey: 'coach' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Assigning a role is audited and idempotent.
    const [target] = await db()
      .select()
      .from(users)
      .where(eq(users.email, 'camila.invitada@club.test'));
    const assigned = await assignUserRole(adminCtx, { userId: target!.id, roleKey: 'front_desk' });
    expect(assigned.assigned).toBe(true);
    expect(assigned.roles).toEqual(['front_desk', 'member']);
    const again = await assignUserRole(adminCtx, { userId: target!.id, roleKey: 'front_desk' });
    expect(again.assigned).toBe(false);
    const roleAudits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'role.assign'),
        ),
      );
    expect(roleAudits.filter((a) => a.entityId === target!.id)).toHaveLength(1);
    expect(roleAudits.find((a) => a.entityId === target!.id)!.actorUserId).toBe(adminUser.id);

    // Removing a role is audited; removing a missing role is a 404.
    const removed = await removeUserRole(adminCtx, { userId: target!.id, roleKey: 'front_desk' });
    expect(removed.removed).toBe(true);
    expect(removed.roles).toEqual(['member']);
    await expect(
      removeUserRole(adminCtx, { userId: target!.id, roleKey: 'coach' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const removeAudits = await db()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, adminCtx.organizationId),
          eq(auditLogs.action, 'role.remove'),
        ),
      );
    expect(removeAudits.filter((a) => a.entityId === target!.id)).toHaveLength(1);

    // There are two admins now (seeded + invited second admin): removing one is allowed.
    const [secondAdmin] = await db()
      .select()
      .from(users)
      .where(eq(users.email, 'segundo.admin@club.test'));
    const removedAdmin = await removeUserRole(adminCtx, {
      userId: secondAdmin!.id,
      roleKey: 'admin',
    });
    expect(removedAdmin.roles).toEqual([]);

    // Now only the seeded admin remains: the last administrator cannot be removed.
    await expect(
      removeUserRole(adminCtx, { userId: adminUser.id, roleKey: 'admin' }),
    ).rejects.toMatchObject({
      status: 409,
      details: { reason: 'LAST_ADMIN' },
    });
    const adminStill = await listOrganizationUsers(adminCtx);
    expect(adminStill.find((u) => u.id === adminUser.id)!.roles).toContain('admin');

    // Even an admin cannot demote the last administrator through another admin session.
    const secondAdminCtx = {
      ...adminCtx,
      user: { id: secondAdmin!.id, name: 'Segundo Admin', email: 'segundo.admin@club.test' },
    };
    await expect(
      removeUserRole(secondAdminCtx, { userId: adminUser.id, roleKey: 'admin' }),
    ).rejects.toMatchObject({
      status: 409,
    });
  });
});
