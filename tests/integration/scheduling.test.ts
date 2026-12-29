import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, count, eq } from 'drizzle-orm';
import {
  attendanceRecords,
  auditLogs,
  charges,
  enrollments,
  invoiceLines,
  invoices,
  members,
  notificationDeliveries,
  notifications,
  programSessions,
  programs,
  resourceBlocks,
  sports,
  users,
  waitlistEntries,
} from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { buildOrgContext, type OrgContext } from '@/modules/organizations/context';
import { createMember } from '@/modules/members/service';
import { createFacility, listFacilities, setFacilityActive } from '@/modules/scheduling/facilities';
import {
  createProgram,
  getProgramDetail,
  listCatalogPrograms,
  listPrograms,
  updateProgram,
} from '@/modules/scheduling/programs';
import {
  acceptWaitlistOffer,
  cancelEnrollment,
  enrollMember,
  expireWaitlistOffers,
  joinWaitlist,
  leaveWaitlist,
} from '@/modules/scheduling/enrollments';
import {
  cancelBooking,
  cancelStaffBlock,
  createBooking,
  createStaffBlock,
  getBooking,
  listBookings,
  listStaffBlocks,
} from '@/modules/scheduling/bookings';
import { markAttendance } from '@/modules/scheduling/attendance';
import { getCalendar, getCatalogProgramDetail } from '@/modules/scheduling/calendar';
import { runBilling } from '@/modules/finance/billing';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { weekdayOfDate } from '@/modules/scheduling/recurrence';
import { jobHandlers } from '@/modules/jobs/handlers';
import {
  assignRole,
  createOrganization,
  createUser,
  resetAndSeed,
  seedAdminCredentials,
} from './helpers';

const db = () => getDb();
const TZ = 'America/Bogota';

type TestUser = { id: string; name: string; email: string };

let adminCtx: OrgContext;
let today: string;
let tomorrow: string;

async function ctxFor(user: TestUser): Promise<OrgContext> {
  return buildOrgContext({ user, session: { id: 'session-scheduling-test' } });
}

async function makeStaff(role: string, email: string) {
  const user = await createUser({ name: `Staff ${role}`, email });
  await assignRole(user.id, adminCtx.organizationId, role);
  return { user, ctx: await ctxFor(user) };
}

let memberCounter = 0;
async function makeMember(account = true) {
  memberCounter += 1;
  const firstName = 'Socio';
  const lastName = `Agenda ${memberCounter}`;
  const email = `agenda.${memberCounter}.${Date.now()}@club.test`;
  const member = await createMember(adminCtx, {
    firstName,
    lastName,
    birthDate: '1992-05-05',
    email,
    documentNumber: `SCH-${memberCounter}-${Date.now()}`,
  });
  if (!account) return { member, user: null, ctx: null };
  const user = await createUser({ name: `${firstName} ${lastName}`, email });
  await assignRole(user.id, adminCtx.organizationId, 'member');
  await db().update(members).set({ userId: user.id }).where(eq(members.id, member.id));
  return { member, user, ctx: await ctxFor(user) };
}

async function makeFacility(name: string, hourlyFeeCents = 0) {
  return createFacility(adminCtx, {
    name,
    facilityType: 'court',
    hourlyFeeCents,
  });
}

interface GroupProgramOptions {
  name: string;
  facilityId?: string | null;
  coachUserId?: string | null;
  capacity?: number | null;
  priceCents?: number;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  waitlistEnabled?: boolean;
  waitlistOfferExpiryHours?: number | null;
  kind?: 'group_class' | 'clinic' | 'camp' | 'event';
}

async function makeProgram(options: GroupProgramOptions) {
  const startDate = options.startDate ?? today;
  const endDate = options.endDate ?? addDaysToDateOnly(startDate, 14);
  return createProgram(adminCtx, {
    kind: options.kind ?? 'group_class',
    name: options.name,
    facilityId: options.facilityId ?? null,
    coachUserId: options.coachUserId ?? null,
    capacity: options.capacity === undefined ? 2 : options.capacity,
    priceCents: options.priceCents ?? 12_000_000,
    billingCadence: 'monthly',
    startDate,
    endDate,
    recurrenceWeekday: weekdayOfDate(startDate),
    startTime: options.startTime ?? '09:00',
    endTime: options.endTime ?? '10:30',
    waitlistEnabled: options.waitlistEnabled ?? true,
    waitlistOfferExpiryHours: options.waitlistOfferExpiryHours ?? 1,
  });
}

beforeEach(async () => {
  memberCounter = 0;
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  const adminUser = { id: row!.id, name: row!.name, email: row!.email };
  adminCtx = await ctxFor(adminUser);
  today = getDateKeyInTimeZone(new Date(), TZ);
  tomorrow = addDaysToDateOnly(today, 1);
});

afterAll(async () => {
  await closeDb();
});

describe('facilities, programs and session generation', () => {
  it('creates facilities and programs, materializes sessions and skips conflicts', async () => {
    const frontDesk = await makeStaff('front_desk', 'frontdesk.sched@club.test');
    const coach = await makeStaff('coach', 'coach.sched@club.test');

    const court = await makeFacility('Cancha Central');
    expect(court).toMatchObject({
      organizationId: adminCtx.organizationId,
      active: true,
      sportKey: 'tennis',
    });
    await expect(makeFacility('Cancha Central')).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createFacility(frontDesk.ctx, { name: 'Cancha Recepción', facilityType: 'court' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const archived = await setFacilityActive(adminCtx, court.id, false);
    expect(archived.active).toBe(false);
    await setFacilityActive(adminCtx, court.id, true);

    const groupClass = await makeProgram({
      name: 'Clase adultos',
      facilityId: court.id,
      coachUserId: coach.user.id,
      capacity: 2,
    });
    expect(groupClass).toMatchObject({ kind: 'group_class', capacity: 2, priceCents: 12_000_000 });
    const sessions = await db()
      .select()
      .from(programSessions)
      .where(eq(programSessions.programId, groupClass.id))
      .orderBy(programSessions.startsAt);
    // Weekly on the start weekday across a 15-day window → 3 occurrences.
    expect(sessions).toHaveLength(3);
    expect(sessions.every((s) => s.status === 'scheduled' && s.capacity === 2)).toBe(true);
    expect(sessions[0]!.startsAt.toISOString()).toBe(
      zonedDateTimeToUtc(today, '09:00', TZ).toISOString(),
    );
    const blocks = await db()
      .select()
      .from(resourceBlocks)
      .where(eq(resourceBlocks.organizationId, adminCtx.organizationId));
    expect(blocks).toHaveLength(6); // 3 sessions × (facility + coach)
    expect(
      blocks.filter((b) => b.resourceType === 'facility' && b.resourceId === court.id),
    ).toHaveLength(3);
    expect(
      blocks.filter((b) => b.resourceType === 'coach' && b.resourceId === coach.user.id),
    ).toHaveLength(3);

    // A second program overlapping the same court and coach generates no sessions (conflicts skipped).
    const conflicting = await makeProgram({
      name: 'Clase en conflicto',
      facilityId: court.id,
      coachUserId: coach.user.id,
    });
    const conflictingSessions = await db()
      .select()
      .from(programSessions)
      .where(eq(programSessions.programId, conflicting.id));
    expect(conflictingSessions).toHaveLength(0);

    // A clinic in a different time slot gets daily sessions.
    const clinic = await makeProgram({
      name: 'Clínica de verano',
      kind: 'clinic',
      facilityId: court.id,
      coachUserId: coach.user.id,
      startDate: today,
      endDate: tomorrow,
      startTime: '15:00',
      endTime: '16:30',
    });
    const clinicSessions = await db()
      .select()
      .from(programSessions)
      .where(eq(programSessions.programId, clinic.id));
    expect(clinicSessions).toHaveLength(2);

    // Admin edits price without touching the schedule; sessions stay unchanged.
    const updated = await updateProgram(adminCtx, groupClass.id, { priceCents: 15_000_000 });
    expect(updated.priceCents).toBe(15_000_000);
    expect(
      await db().select().from(programSessions).where(eq(programSessions.programId, groupClass.id)),
    ).toHaveLength(3);

    const detail = await getProgramDetail(adminCtx, groupClass.id);
    expect(detail.program.coachName).toBe('Staff coach');
    expect(detail.program.facilityName).toBe('Cancha Central');
    expect(detail.sessions).toHaveLength(3);
    expect(detail.sessions[0]?.facilityName).toBe('Cancha Central');

    // Staff list: club-wide sees all; front desk can view but not create; coach sees own programs.
    const adminList = await listPrograms(adminCtx);
    expect(adminList.total).toBe(3);
    await expect(
      createProgram(frontDesk.ctx, {
        name: 'No permitido',
        kind: 'clinic',
        startDate: today,
        endDate: today,
        startTime: '18:00',
        endTime: '19:00',
        capacity: 5,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const coachList = await listPrograms(coach.ctx);
    expect(coachList.items.map((p) => p.id).sort()).toEqual(
      [groupClass.id, conflicting.id, clinic.id].sort(),
    );
    const otherCoach = await makeStaff('coach', 'coach2.sched@club.test');
    const otherCoachList = await listPrograms(otherCoach.ctx);
    expect(otherCoachList.items).toHaveLength(0);
    await expect(getProgramDetail(otherCoach.ctx, groupClass.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // Catalog only exposes active session-based programs to members.
    const member = await makeMember();
    const catalog = await listCatalogPrograms(member.ctx!);
    expect(catalog.map((p) => p.id)).toContain(groupClass.id);
    expect(catalog.every((p) => p.kind !== 'private_lesson')).toBe(true);

    // Tenant isolation.
    const otherOrg = await createOrganization('club-sched-b', 'Club Agenda B');
    const otherCtx: OrgContext = {
      ...adminCtx,
      organizationId: otherOrg.id,
      organization: { id: otherOrg.id, name: otherOrg.name, slug: otherOrg.slug },
    };
    await expect(getProgramDetail(otherCtx, groupClass.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listFacilities(otherCtx)).toHaveLength(0);
    expect((await listPrograms(otherCtx)).total).toBe(0);
    // Same facility name is allowed in another tenant.
    await db().insert(sports).values({ organizationId: otherOrg.id, key: 'tennis', name: 'Tenis' });
    const otherFacility = await createFacility(otherCtx, { name: 'Cancha Central' });
    expect(otherFacility.organizationId).toBe(otherOrg.id);
  });
});

describe('enrollments, capacity and waitlist', () => {
  it('enrolls members, charges tuition, enforces capacity and promotes the waitlist', async () => {
    const frontDesk = await makeStaff('front_desk', 'frontdesk.enroll@club.test');
    const coach = await makeStaff('coach', 'coach.enroll@club.test');
    const court = await makeFacility('Cancha 2');
    const program = await makeProgram({
      name: 'Clase principiantes',
      facilityId: court.id,
      coachUserId: coach.user.id,
      capacity: 2,
      priceCents: 12_000_000,
      waitlistOfferExpiryHours: 1,
    });

    const a = await makeMember();
    const b = await makeMember();
    const c = await makeMember();
    const d = await makeMember();

    // Member self-enrolls; charge + blocks + notification outbox are created.
    const enrollmentA = await enrollMember(a.ctx!, { programId: program.id });
    expect(enrollmentA).toMatchObject({
      programId: program.id,
      memberId: a.member.id,
      status: 'active',
      priceCents: 12_000_000,
      billingCadence: 'monthly',
      enrolledByUserId: a.user!.id,
    });
    const chargesA = await db()
      .select()
      .from(charges)
      .where(and(eq(charges.memberId, a.member.id), eq(charges.sourceId, enrollmentA.id)));
    expect(chargesA).toHaveLength(1);
    expect(chargesA[0]).toMatchObject({
      type: 'class_tuition',
      amountCents: 12_000_000,
      status: 'open',
      sourceType: 'enrollment',
      dueDate: today,
      dedupeKey: `enrollment:${enrollmentA.id}`,
    });
    const memberBlocksA = await db()
      .select()
      .from(resourceBlocks)
      .where(
        and(
          eq(resourceBlocks.organizationId, adminCtx.organizationId),
          eq(resourceBlocks.resourceType, 'member'),
          eq(resourceBlocks.resourceId, a.member.id),
        ),
      );
    const futureSessions = await db()
      .select()
      .from(programSessions)
      .where(
        and(eq(programSessions.programId, program.id), eq(programSessions.status, 'scheduled')),
      );
    const futureCount = futureSessions.filter((s) => s.endsAt.getTime() > Date.now()).length;
    expect(memberBlocksA).toHaveLength(futureCount);
    expect(futureCount).toBeGreaterThanOrEqual(2);
    const enrollmentNotifications = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, adminCtx.organizationId),
          eq(notifications.eventKey, 'enrollment_confirmed'),
        ),
      );
    expect(enrollmentNotifications).toHaveLength(1);
    expect(enrollmentNotifications[0]).toMatchObject({ category: 'scheduling', readAt: null });
    expect(enrollmentNotifications[0]!.title).toContain(program.name);

    // Duplicate enrollment and coach attempts are rejected.
    await expect(enrollMember(a.ctx!, { programId: program.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      enrollMember(coach.ctx, { programId: program.id, memberId: b.member.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Front desk (enrollments:manage) enrolls the second member.
    const enrollmentB = await enrollMember(frontDesk.ctx, {
      programId: program.id,
      memberId: b.member.id,
    });
    expect(enrollmentB.memberId).toBe(b.member.id);

    // Program is full: third member cannot enroll but can join the waitlist.
    await expect(enrollMember(c.ctx!, { programId: program.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    const waitC = await joinWaitlist(c.ctx!, { programId: program.id });
    expect(waitC).toMatchObject({ status: 'waiting', position: 1, memberId: c.member.id });
    await expect(joinWaitlist(c.ctx!, { programId: program.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      enrollMember(adminCtx, { programId: program.id, memberId: c.member.id }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Staff with bookings:override can exceed capacity with an audited reason.
    const enrollmentD = await enrollMember(adminCtx, {
      programId: program.id,
      memberId: d.member.id,
      overrideReason: 'Cupo autorizado por dirección',
    });
    expect(enrollmentD.memberId).toBe(d.member.id);
    const overrideAudit = await db()
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, 'enrollment.create'), eq(auditLogs.entityId, enrollmentD.id)),
      );
    expect(overrideAudit[0]?.diff).toMatchObject({
      overriddenRules: ['capacity'],
      overrideReason: 'Cupo autorizado por dirección',
    });

    // Cancelling the over-capacity enrollment releases its blocks, but the
    // regular seats are still full so no waitlist offer is made yet.
    const cancelledD = await cancelEnrollment(frontDesk.ctx, enrollmentD.id, {
      reason: 'Cambio de horario',
    });
    expect(cancelledD.status).toBe('cancelled');
    const blocksD = await db()
      .select()
      .from(resourceBlocks)
      .where(
        and(eq(resourceBlocks.resourceType, 'member'), eq(resourceBlocks.resourceId, d.member.id)),
      );
    expect(blocksD).toHaveLength(0);
    const entryStatus = async (id: string) =>
      (await db().select().from(waitlistEntries).where(eq(waitlistEntries.id, id)))[0]!;
    expect((await entryStatus(waitC.id)).status).toBe('waiting');

    // Cancelling a regular seat offers it to the first waiting entry (C).
    await cancelEnrollment(frontDesk.ctx, enrollmentB.id, { reason: 'Traslado' });
    const entryC = await entryStatus(waitC.id);
    expect(entryC.status).toBe('offered');
    expect(entryC.offerExpiresAt).toBeInstanceOf(Date);
    const offerNotifications = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, adminCtx.organizationId),
          eq(notifications.eventKey, 'waitlist_offer'),
        ),
      );
    expect(offerNotifications).toHaveLength(1);
    expect(offerNotifications[0]!.category).toBe('waitlist');
    expect(offerNotifications[0]!.title).toContain(program.name);
    // The in-app delivery is recorded as sent at creation time.
    const offerDeliveries = await db()
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, offerNotifications[0]!.id));
    expect(offerDeliveries.map((row) => [row.channel, row.status]).sort()).toEqual([
      ['email', 'skipped'],
      ['in_app', 'sent'],
    ]);

    // Accepting the offer converts it into an enrollment (with charge) atomically.
    const acceptedEnrollment = await acceptWaitlistOffer(c.ctx!, waitC.id);
    expect(acceptedEnrollment).toMatchObject({ memberId: c.member.id, status: 'active' });
    const [acceptedEntry] = await db()
      .select()
      .from(waitlistEntries)
      .where(eq(waitlistEntries.id, waitC.id));
    expect(acceptedEntry?.status).toBe('accepted');
    const chargesC = await db()
      .select()
      .from(charges)
      .where(and(eq(charges.memberId, c.member.id), eq(charges.sourceType, 'enrollment')));
    expect(chargesC).toHaveLength(1);
    const blocksC = await db()
      .select()
      .from(resourceBlocks)
      .where(
        and(eq(resourceBlocks.resourceType, 'member'), eq(resourceBlocks.resourceId, c.member.id)),
      );
    expect(blocksC).toHaveLength(futureCount);

    // Member can cancel their own enrollment; blocks are released and cancellation is audited.
    const cancelledC = await cancelEnrollment(c.ctx!, acceptedEnrollment.id, { reason: 'Viaje' });
    expect(cancelledC.status).toBe('cancelled');
    const blocksCAfter = await db()
      .select()
      .from(resourceBlocks)
      .where(
        and(eq(resourceBlocks.resourceType, 'member'), eq(resourceBlocks.resourceId, c.member.id)),
      );
    expect(blocksCAfter).toHaveLength(0);

    // Member time conflicts block enrollment in another program at the same time.
    const overlapping = await makeProgram({
      name: 'Otra clase misma hora',
      facilityId: null,
      coachUserId: null,
      capacity: 5,
      startDate: today,
      endDate: addDaysToDateOnly(today, 14),
      startTime: '09:00',
      endTime: '10:30',
    });
    await expect(enrollMember(a.ctx!, { programId: overlapping.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    // A different time slot is fine.
    const otherTime = await makeProgram({
      name: 'Clase otro horario',
      capacity: 5,
      startDate: today,
      endDate: addDaysToDateOnly(today, 14),
      startTime: '18:00',
      endTime: '19:00',
    });
    const enrollmentOther = await enrollMember(a.ctx!, { programId: otherTime.id });
    expect(enrollmentOther.status).toBe('active');

    // Unused variables kept intentionally for clarity of ids in scope.
    void enrollmentA;
    void enrollmentB;
    void enrollmentOther;
  });

  it('expires offers and promotes the next waiting entry in order; enforces concurrent capacity', async () => {
    const frontDesk = await makeStaff('front_desk', 'frontdesk.wait@club.test');
    const program = await makeProgram({
      name: 'Clase cupo uno',
      capacity: 1,
      startDate: tomorrow,
      endDate: addDaysToDateOnly(tomorrow, 14),
      startTime: '18:00',
      endTime: '19:00',
      waitlistOfferExpiryHours: 1,
    });
    const [a, b, c] = await Promise.all([makeMember(), makeMember(), makeMember()]);
    await enrollMember(a.ctx!, { programId: program.id });
    const waitB = await joinWaitlist(b.ctx!, { programId: program.id });
    const waitC = await joinWaitlist(c.ctx!, { programId: program.id });
    expect(waitB.position).toBe(1);
    expect(waitC.position).toBe(2);

    // Staff cancel frees the seat and offers it to B (first in order).
    const enrollmentA = (
      await db().select().from(enrollments).where(eq(enrollments.memberId, a.member.id))
    )[0]!;
    await cancelEnrollment(frontDesk.ctx, enrollmentA.id, {});
    const entryAfterCancel = async (id: string) =>
      (await db().select().from(waitlistEntries).where(eq(waitlistEntries.id, id)))[0]!;
    expect((await entryAfterCancel(waitB.id)).status).toBe('offered');
    expect((await entryAfterCancel(waitC.id)).status).toBe('waiting');

    // Running the expiry job before the deadline changes nothing.
    const early = await expireWaitlistOffers(adminCtx);
    expect(early).toEqual({ expired: 0, offered: 0 });

    // Once the offer is overdue, B expires and C is offered the seat.
    const later = await expireWaitlistOffers(adminCtx, {
      now: new Date(Date.now() + 2 * 3_600_000),
    });
    expect(later).toEqual({ expired: 1, offered: 1 });
    expect((await entryAfterCancel(waitB.id)).status).toBe('expired');
    expect((await entryAfterCancel(waitC.id)).status).toBe('offered');
    await expect(acceptWaitlistOffer(b.ctx!, waitB.id)).rejects.toBeInstanceOf(ConflictError);

    // C accepts and gets the seat.
    const enrollmentC = await acceptWaitlistOffer(c.ctx!, waitC.id);
    expect(enrollmentC.memberId).toBe(c.member.id);
    expect((await entryAfterCancel(waitC.id)).status).toBe('accepted');

    // An expired offer is rejected and advances the queue.
    const [d, e] = await Promise.all([makeMember(), makeMember()]);
    await cancelEnrollment(frontDesk.ctx, enrollmentC.id, {});
    // No one waiting yet: seat is free; enroll D to fill it again.
    await enrollMember(d.ctx!, { programId: program.id });
    const waitE = await joinWaitlist(e.ctx!, { programId: program.id });
    // E is the only waiting entry; cancelling D offers it to E, then E accepts.
    const enrollmentD = (
      await db().select().from(enrollments).where(eq(enrollments.memberId, d.member.id))
    )[0]!;
    await cancelEnrollment(frontDesk.ctx, enrollmentD.id, {});
    expect((await entryAfterCancel(waitE.id)).status).toBe('offered');
    await acceptWaitlistOffer(e.ctx!, waitE.id);

    // Leaving the waitlist on a full program.
    await joinWaitlist(a.ctx!, { programId: program.id });
    const [entryA] = await db()
      .select()
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.programId, program.id),
          eq(waitlistEntries.memberId, a.member.id),
          eq(waitlistEntries.status, 'waiting'),
        ),
      );
    expect(entryA).toBeTruthy();
    const left = await leaveWaitlist(a.ctx!, entryA!.id);
    expect(left.status).toBe('cancelled');

    // Concurrent enrollments on a capacity-1 program: exactly one wins.
    const raceProgram = await makeProgram({
      name: 'Clase concurrida',
      capacity: 1,
      startDate: tomorrow,
      endDate: addDaysToDateOnly(tomorrow, 7),
      startTime: '20:00',
      endTime: '21:00',
    });
    const [f, g] = await Promise.all([makeMember(), makeMember()]);
    const results = await Promise.allSettled([
      enrollMember(f.ctx!, { programId: raceProgram.id }),
      enrollMember(g.ctx!, { programId: raceProgram.id }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    const [activeCount] = await db()
      .select({ value: count() })
      .from(enrollments)
      .where(and(eq(enrollments.programId, raceProgram.id), eq(enrollments.status, 'active')));
    expect(Number(activeCount?.value)).toBe(1);
  });

  it('runs waitlist expiry through the worker job handler', async () => {
    const handler = jobHandlers['waitlist.expire_offers'];
    expect(handler).toBeTruthy();
    const program = await makeProgram({
      name: 'Clase job',
      capacity: 1,
      startDate: tomorrow,
      endDate: addDaysToDateOnly(tomorrow, 7),
      startTime: '18:00',
      endTime: '19:00',
      waitlistOfferExpiryHours: 1,
    });
    const [a, b] = await Promise.all([makeMember(), makeMember()]);
    await enrollMember(a.ctx!, { programId: program.id });
    await joinWaitlist(b.ctx!, { programId: program.id });
    const enrollmentA = (
      await db().select().from(enrollments).where(eq(enrollments.memberId, a.member.id))
    )[0]!;
    await cancelEnrollment(adminCtx, enrollmentA.id, {});
    // Force the offer into the past, then run the registered handler.
    await db()
      .update(waitlistEntries)
      .set({ offerExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(waitlistEntries.programId, program.id));
    await handler!(
      {
        id: 'job-waitlist-test',
        organizationId: adminCtx.organizationId,
        type: 'waitlist.expire_offers',
        payload: {},
        dedupeKey: null,
        status: 'running',
        runAt: new Date(),
        attempts: 1,
        maxAttempts: 5,
        lastError: null,
        lockedAt: new Date(),
        lockedBy: 'test-worker',
        completedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      { workerId: 'test-worker' },
    );
    const [entry] = await db()
      .select()
      .from(waitlistEntries)
      .where(eq(waitlistEntries.programId, program.id));
    expect(entry?.status).toBe('expired');
  });
});

describe('bookings, staff blocks and conflict prevention', () => {
  it('prevents overlaps under concurrency, enforces horizon/block rules and charges bookings', async () => {
    const frontDesk = await makeStaff('front_desk', 'frontdesk.book@club.test');
    const coach = await makeStaff('coach', 'coach.book@club.test');
    const court1 = await makeFacility('Cancha 1', 6_000_000);
    const court2 = await makeFacility('Cancha 2', 6_000_000);
    const privateLesson = await createProgram(adminCtx, {
      kind: 'private_lesson',
      name: 'Clase privada individual',
      facilityId: court1.id,
      coachUserId: coach.user.id,
      priceCents: 8_000_000,
      billingCadence: 'package',
      startDate: today,
    });

    const a = await makeMember();
    const b = await makeMember();
    const c = await makeMember();
    const at = (date: string, time: string) => zonedDateTimeToUtc(date, time, TZ).toISOString();

    // Two members race for the same court slot: exactly one booking succeeds.
    // Two days ahead keeps the cancellation outside the 24h late window at any run time.
    const raceStarts = at(addDaysToDateOnly(today, 2), '12:00');
    const race = await Promise.allSettled([
      createBooking(a.ctx!, {
        kind: 'facility_reservation',
        facilityId: court1.id,
        startsAt: raceStarts,
        durationMinutes: 60,
      }),
      createBooking(b.ctx!, {
        kind: 'facility_reservation',
        facilityId: court1.id,
        startsAt: raceStarts,
        durationMinutes: 60,
      }),
    ]);
    const winnerIndex = race.findIndex((r) => r.status === 'fulfilled');
    const loserIndex = race.findIndex((r) => r.status === 'rejected');
    expect(winnerIndex).toBeGreaterThanOrEqual(0);
    expect(loserIndex).toBeGreaterThanOrEqual(0);
    expect((race[loserIndex] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    const winner = (
      race[winnerIndex] as PromiseFulfilledResult<Awaited<ReturnType<typeof createBooking>>>
    ).value;
    expect(winner).toMatchObject({
      kind: 'facility_reservation',
      facilityId: court1.id,
      status: 'scheduled',
      priceCents: 6_000_000,
    });
    const winnerBookingCharges = await db()
      .select()
      .from(charges)
      .where(and(eq(charges.sourceType, 'booking'), eq(charges.sourceId, winner.id)));
    expect(winnerBookingCharges).toHaveLength(1);
    expect(winnerBookingCharges[0]).toMatchObject({
      type: 'facility_fee',
      amountCents: 6_000_000,
      status: 'open',
    });
    const winningBlocks = await db()
      .select()
      .from(resourceBlocks)
      .where(and(eq(resourceBlocks.sourceType, 'booking'), eq(resourceBlocks.sourceId, winner.id)));
    expect(winningBlocks.map((row) => row.resourceType).sort()).toEqual(['facility', 'member']);
    const bookingNotifications = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, adminCtx.organizationId),
          eq(notifications.eventKey, 'booking_confirmed'),
        ),
      );
    expect(bookingNotifications).toHaveLength(1);
    expect(bookingNotifications[0]!.category).toBe('scheduling');
    expect(bookingNotifications[0]!.body).toContain('reserva de cancha');

    // Cancelling the winning booking releases the slot so the other member can book it.
    const winnerActor = winnerIndex === 0 ? a : b;
    const loserActor = loserIndex === 0 ? a : b;
    const cancelledWinner = await cancelBooking(winnerActor.ctx!, winner.id, {});
    expect(cancelledWinner.lateCancellation).toBe(false);
    expect(
      await db()
        .select()
        .from(resourceBlocks)
        .where(
          and(eq(resourceBlocks.sourceType, 'booking'), eq(resourceBlocks.sourceId, winner.id)),
        ),
    ).toHaveLength(0);
    const rebooked = await createBooking(loserActor.ctx!, {
      kind: 'facility_reservation',
      facilityId: court1.id,
      startsAt: raceStarts,
      durationMinutes: 60,
    });
    expect(rebooked.memberId).toBe(loserActor.member.id);

    // A member cannot double-book themselves across two facilities at the same time.
    const cBooking = await createBooking(c.ctx!, {
      kind: 'facility_reservation',
      facilityId: court2.id,
      startsAt: at(tomorrow, '14:00'),
      durationMinutes: 60,
    });
    expect(cBooking.status).toBe('scheduled');
    await expect(
      createBooking(c.ctx!, {
        kind: 'facility_reservation',
        facilityId: court1.id,
        startsAt: at(tomorrow, '14:00'),
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    // Members cannot book for someone else.
    await expect(
      createBooking(c.ctx!, {
        kind: 'facility_reservation',
        memberId: a.member.id,
        facilityId: court1.id,
        startsAt: at(addDaysToDateOnly(tomorrow, 1), '08:00'),
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Coaches have no booking permission.
    await expect(
      createBooking(coach.ctx, {
        kind: 'facility_reservation',
        facilityId: court2.id,
        startsAt: at(addDaysToDateOnly(tomorrow, 1), '08:00'),
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Booking cancellation notification.
    const cancelNotifications = await db()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, adminCtx.organizationId),
          eq(notifications.eventKey, 'booking_cancelled'),
        ),
      );
    expect(cancelNotifications).toHaveLength(1);
    expect(cancelNotifications[0]!.body).toContain('cancelada');

    // Horizon rule: members are blocked beyond 14 days; staff with bookings:override can override with a reason.
    const farStarts = at(addDaysToDateOnly(today, 20), '10:00');
    await expect(
      createBooking(c.ctx!, {
        kind: 'facility_reservation',
        facilityId: court2.id,
        startsAt: farStarts,
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createBooking(adminCtx, {
        kind: 'facility_reservation',
        memberId: b.member.id,
        facilityId: court2.id,
        startsAt: farStarts,
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const overridden = await createBooking(adminCtx, {
      kind: 'facility_reservation',
      memberId: b.member.id,
      facilityId: court2.id,
      startsAt: farStarts,
      durationMinutes: 60,
      overrideReason: 'Reserva institucional autorizada',
    });
    expect(overridden.status).toBe('scheduled');
    const [overrideAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'booking.create'), eq(auditLogs.entityId, overridden.id)));
    expect(overrideAudit?.diff).toMatchObject({
      overriddenRules: ['horizon'],
      overrideReason: 'Reserva institucional autorizada',
    });

    // Staff blocks: only admin/club manager (bookings:block) can block; blocks prevent bookings.
    await expect(
      createStaffBlock(frontDesk.ctx, {
        resourceType: 'facility',
        resourceId: court1.id,
        startsAt: at(tomorrow, '16:00'),
        endsAt: at(tomorrow, '18:00'),
        reason: 'Mantenimiento',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const block = await createStaffBlock(adminCtx, {
      resourceType: 'facility',
      resourceId: court1.id,
      startsAt: at(tomorrow, '16:00'),
      endsAt: at(tomorrow, '18:00'),
      reason: 'Mantenimiento de superficie',
    });
    await expect(
      createStaffBlock(adminCtx, {
        resourceType: 'facility',
        resourceId: court1.id,
        startsAt: at(tomorrow, '17:00'),
        endsAt: at(tomorrow, '19:00'),
        reason: 'Solapado',
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createBooking(c.ctx!, {
        kind: 'facility_reservation',
        facilityId: court1.id,
        startsAt: at(tomorrow, '16:30'),
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      cancelBooking(c.ctx!, '00000000-0000-4000-8000-000000000000', {}),
    ).rejects.toBeInstanceOf(NotFoundError);
    await cancelStaffBlock(adminCtx, block.id);
    const afterBlock = await createBooking(c.ctx!, {
      kind: 'facility_reservation',
      facilityId: court1.id,
      startsAt: at(tomorrow, '16:30'),
      durationMinutes: 60,
    });
    expect(afterBlock.status).toBe('scheduled');

    // Private lesson: coach block prevents booking; otherwise price snapshot + charge + 3 blocks.
    await createStaffBlock(adminCtx, {
      resourceType: 'coach',
      resourceId: coach.user.id,
      startsAt: at(tomorrow, '18:00'),
      endsAt: at(tomorrow, '19:00'),
      reason: 'Reunión de entrenadores',
    });
    await expect(
      createBooking(a.ctx!, {
        kind: 'private_lesson',
        programId: privateLesson.id,
        startsAt: at(tomorrow, '18:00'),
        durationMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const lesson = await createBooking(a.ctx!, {
      kind: 'private_lesson',
      programId: privateLesson.id,
      startsAt: at(tomorrow, '20:00'),
      durationMinutes: 60,
    });
    expect(lesson).toMatchObject({
      kind: 'private_lesson',
      programId: privateLesson.id,
      coachUserId: coach.user.id,
      facilityId: court1.id,
      priceCents: 8_000_000,
    });
    const lessonBlocks = await db()
      .select()
      .from(resourceBlocks)
      .where(and(eq(resourceBlocks.sourceType, 'booking'), eq(resourceBlocks.sourceId, lesson.id)));
    expect(lessonBlocks.map((row) => row.resourceType).sort()).toEqual([
      'coach',
      'facility',
      'member',
    ]);
    const lessonCharges = await db()
      .select()
      .from(charges)
      .where(and(eq(charges.sourceType, 'booking'), eq(charges.sourceId, lesson.id)));
    expect(lessonCharges[0]).toMatchObject({ type: 'private_lesson', amountCents: 8_000_000 });

    // Late cancellation flag and staff override with reason (audited).
    const soon = new Date(Date.now() + 2 * 3_600_000);
    const lateBooking = await createBooking(b.ctx!, {
      kind: 'facility_reservation',
      facilityId: court2.id,
      startsAt: soon.toISOString(),
      durationMinutes: 60,
    });
    const lateCancelled = await cancelBooking(b.ctx!, lateBooking.id, { reason: 'Imprevisto' });
    expect(lateCancelled.lateCancellation).toBe(true);
    const later = new Date(Date.now() + 4 * 3_600_000).toISOString();
    const lateBooking2 = await createBooking(b.ctx!, {
      kind: 'facility_reservation',
      facilityId: court2.id,
      startsAt: later,
      durationMinutes: 60,
    });
    const overriddenCancel = await cancelBooking(adminCtx, lateBooking2.id, {
      reason: 'Emergencia familiar',
      overrideReason: 'Exonerado por dirección',
    });
    expect(overriddenCancel.lateCancellation).toBe(false);
    const [cancelAudit] = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'booking.cancel'), eq(auditLogs.entityId, lateBooking2.id)));
    expect(cancelAudit?.diff).toMatchObject({
      late: false,
      overrideReason: 'Exonerado por dirección',
    });

    // Scoped booking lists: members see own; coach sees own lessons; club-wide staff see all.
    const memberList = await listBookings(a.ctx!);
    expect(memberList.items.every((item) => item.memberId === a.member.id)).toBe(true);
    expect(memberList.items.map((item) => item.id)).toContain(lesson.id);
    expect(memberList.items.some((item) => item.id === cBooking.id)).toBe(false);
    const coachList = await listBookings(coach.ctx);
    expect(coachList.items.map((item) => item.id)).toEqual([lesson.id]);
    const deskList = await listBookings(frontDesk.ctx, { pageSize: 100 });
    expect(deskList.total).toBeGreaterThanOrEqual(4);
    expect((await getBooking(a.ctx!, lesson.id)).facilityName).toBe('Cancha 1');
    await expect(getBooking(a.ctx!, cBooking.id)).rejects.toBeInstanceOf(NotFoundError);
    const blocks = await listStaffBlocks(adminCtx);
    expect(blocks).toHaveLength(1);
    await expect(listStaffBlocks(a.ctx!)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('attendance, calendar scoping and billing sweep', () => {
  it('tracks attendance, scopes the calendar and invoices enrollment/booking charges', async () => {
    const frontDesk = await makeStaff('front_desk', 'frontdesk.cal@club.test');
    const coach = await makeStaff('coach', 'coach.cal@club.test');
    const coach2 = await makeStaff('coach', 'coach2.cal@club.test');
    const court = await makeFacility('Cancha Calendario', 6_000_000);
    const program = await makeProgram({
      name: 'Clase calendario',
      facilityId: court.id,
      coachUserId: coach.user.id,
      capacity: 3,
      priceCents: 12_000_000,
    });

    const a = await makeMember();
    const b = await makeMember();
    const c = await makeMember();
    await enrollMember(a.ctx!, { programId: program.id });
    await enrollMember(frontDesk.ctx, { programId: program.id, memberId: b.member.id });

    const detail = await getProgramDetail(adminCtx, program.id);
    expect(detail.sessions).toHaveLength(3);
    const sessionId = detail.sessions[0]!.id;

    // Coach marks attendance; re-marking updates the same record (upsert).
    const present = await markAttendance(coach.ctx, sessionId, {
      memberId: a.member.id,
      status: 'present',
    });
    expect(present.status).toBe('present');
    expect(present.markedByUserId).toBe(coach.user.id);
    const updated = await markAttendance(adminCtx, sessionId, {
      memberId: a.member.id,
      status: 'late',
    });
    expect(updated.id).toBe(present.id);
    expect(updated.status).toBe('late');
    const attendanceRows = await db()
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.programSessionId, sessionId));
    expect(attendanceRows).toHaveLength(1);
    await expect(
      markAttendance(frontDesk.ctx, sessionId, { memberId: a.member.id, status: 'present' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      markAttendance(coach2.ctx, sessionId, { memberId: a.member.id, status: 'absent' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      markAttendance(adminCtx, sessionId, { memberId: c.member.id, status: 'absent' }),
    ).rejects.toBeInstanceOf(ValidationError);
    const afterDetail = await getProgramDetail(coach.ctx, program.id);
    expect(afterDetail.sessions[0]?.attendance[a.member.id]).toBe('late');
    expect(afterDetail.activeEnrollments.map((e) => e.member.memberId).sort()).toEqual(
      [a.member.id, b.member.id].sort(),
    );

    // A booking for member C and a staff block on the same facility.
    const bookingC = await createBooking(frontDesk.ctx, {
      kind: 'facility_reservation',
      memberId: c.member.id,
      facilityId: court.id,
      startsAt: zonedDateTimeToUtc(tomorrow, '10:00', TZ).toISOString(),
      durationMinutes: 60,
    });
    await createStaffBlock(adminCtx, {
      resourceType: 'facility',
      resourceId: court.id,
      startsAt: zonedDateTimeToUtc(tomorrow, '20:00', TZ).toISOString(),
      endsAt: zonedDateTimeToUtc(tomorrow, '21:00', TZ).toISOString(),
      reason: 'Lavado de cancha',
    });

    const range = { from: today, to: addDaysToDateOnly(tomorrow, 1) };
    // Staff (club-wide) see sessions, the booking and the staff block.
    const staffCalendar = await getCalendar(adminCtx, range);
    expect(staffCalendar.events.some((e) => e.type === 'session')).toBe(true);
    expect(staffCalendar.events.some((e) => e.type === 'booking' && e.id === bookingC.id)).toBe(
      true,
    );
    expect(staffCalendar.events.some((e) => e.type === 'staff_block')).toBe(true);

    // Filter by kind/facility narrows the results.
    const bookingsOnly = await getCalendar(frontDesk.ctx, {
      ...range,
      facilityId: court.id,
      kind: 'booking',
    });
    expect(bookingsOnly.events.map((e) => e.id)).toEqual([bookingC.id]);

    // Member A: sees enrolled class session but not C's booking nor staff blocks.
    const calendarA = await getCalendar(a.ctx!, range);
    expect(calendarA.events.some((e) => e.type === 'session' && e.programId === program.id)).toBe(
      true,
    );
    expect(calendarA.events.some((e) => e.type === 'booking')).toBe(false);
    expect(calendarA.events.some((e) => e.type === 'staff_block')).toBe(false);

    // Member C: sees only their own booking.
    const calendarC = await getCalendar(c.ctx!, range);
    expect(calendarC.events.map((e) => e.id)).toEqual([bookingC.id]);

    // Coach: sees own sessions but not member bookings they do not teach.
    const calendarCoach = await getCalendar(coach.ctx, range);
    expect(
      calendarCoach.events.some((e) => e.type === 'session' && e.coachUserId === coach.user.id),
    ).toBe(true);
    expect(calendarCoach.events.some((e) => e.type === 'booking')).toBe(false);
    const calendarCoach2 = await getCalendar(coach2.ctx, range);
    expect(calendarCoach2.events.some((e) => e.type === 'session')).toBe(false);

    // Catalog detail exposes availability and the viewer's participation.
    const catalogDetail = await getCatalogProgramDetail(a.ctx!, program.id);
    expect(catalogDetail.program).toMatchObject({ enrolledCount: 2, isFull: false, spotsLeft: 1 });
    expect(catalogDetail.enrollments.map((e) => e.memberId)).toContain(a.member.id);
    expect(catalogDetail.sessions).toHaveLength(3);
    expect(catalogDetail.members.map((m) => m.id)).toEqual([a.member.id]);

    // Billing run sweeps open charges of members without subscriptions into invoices.
    const run = await runBilling(adminCtx, { asOfDate: today });
    expect(run.invoicesCreatedCount).toBe(3);
    expect(run.totalBilledCents).toBe(12_000_000 + 12_000_000 + 6_000_000);
    const [invoiceA] = await db().select().from(invoices).where(eq(invoices.memberId, a.member.id));
    expect(invoiceA).toMatchObject({
      status: 'issued',
      totalCents: 12_000_000,
      balanceCents: 12_000_000,
    });
    const linesA = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoiceA!.id));
    expect(linesA).toHaveLength(1);
    expect(linesA[0]).toMatchObject({
      sourceType: 'enrollment',
      description: 'Inscripción: Clase calendario',
      unitAmountCents: 12_000_000,
      lineTotalCents: 12_000_000,
    });
    const [invoiceC] = await db().select().from(invoices).where(eq(invoices.memberId, c.member.id));
    const linesC = await db()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoiceC!.id));
    expect(linesC[0]).toMatchObject({ sourceType: 'booking', unitAmountCents: 6_000_000 });
    // Idempotent rerun creates nothing.
    const rerun = await runBilling(adminCtx, { asOfDate: today });
    expect(rerun.invoicesCreatedCount).toBe(0);

    // Catalog list for member C shows no active enrollment, while listPrograms for staff includes it.
    const catalog = await listCatalogPrograms(c.ctx!);
    expect(catalog.find((p) => p.id === program.id)).toMatchObject({ enrolledCount: 2 });
    void programs;
  });
});
