import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { GET as openapiGET } from '@/app/api/v1/openapi.json/route';
import {
  GET as listFacilitiesGET,
  POST as createFacilityPOST,
} from '@/app/api/v1/facilities/route';
import { POST as createProgramPOST } from '@/app/api/v1/programs/route';
import { GET as sessionsGET } from '@/app/api/v1/programs/[id]/sessions/route';
import { POST as enrollPOST } from '@/app/api/v1/programs/[id]/enrollments/route';
import { POST as waitlistPOST } from '@/app/api/v1/programs/[id]/waitlist/route';
import { POST as cancelEnrollmentPOST } from '@/app/api/v1/enrollments/[id]/cancel/route';
import { POST as acceptOfferPOST } from '@/app/api/v1/waitlist-entries/[id]/accept/route';
import { GET as listBookingsGET, POST as createBookingPOST } from '@/app/api/v1/bookings/route';
import { GET as calendarGET } from '@/app/api/v1/calendar/route';
import { POST as createBlockPOST } from '@/app/api/v1/staff-blocks/route';
import { DELETE as deleteBlockDELETE } from '@/app/api/v1/staff-blocks/[id]/route';
import { POST as attendancePOST } from '@/app/api/v1/sessions/[id]/attendance/route';
import { members, users } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getDateKeyInTimeZone, zonedDateTimeToUtc } from '@/lib/dates';
import { createMember } from '@/modules/members/service';
import { buildOrgContext } from '@/modules/organizations/context';
import { addDaysToDateOnly } from '@/modules/memberships/schedule';
import { assignRole, createUser, resetAndSeed, seedAdminCredentials, signInAs } from './helpers';

const BASE = 'http://localhost:3000';
const TZ = 'America/Bogota';
const db = () => getDb();

function req(path: string, cookie: string, method = 'GET', body?: unknown) {
  return new Request(`${BASE}${path}`, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function withParams<T>(params: T) {
  return { params: Promise.resolve(params) } as never;
}

let adminCookie: string;
let adminCtx: Awaited<ReturnType<typeof buildOrgContext>>;
let aCookie: string;
let bCookie: string;
let aMemberId: string;
let bMemberId: string;

beforeAll(async () => {
  await resetAndSeed();
  const creds = seedAdminCredentials();
  const [row] = await db().select().from(users).where(eq(users.email, creds.email));
  adminCtx = await buildOrgContext({
    user: { id: row!.id, name: row!.name, email: row!.email },
    session: { id: 'session-scheduling-api' },
  });
  adminCookie = (await signInAs(creds.email, creds.password)).cookie;

  async function account(first: string, email: string) {
    const user = await createUser({ name: first, email });
    await assignRole(user.id, adminCtx.organizationId, 'member');
    const member = await createMember(adminCtx, {
      firstName: first,
      lastName: 'Agenda API',
      birthDate: '1990-01-01',
      email,
      documentNumber: `API-${first}`,
    });
    await db().update(members).set({ userId: user.id }).where(eq(members.id, member.id));
    return { memberId: member.id, cookie: (await signInAs(email, 'TestPass123!')).cookie };
  }
  const a = await account('Ana', 'ana.agenda@club.test');
  aMemberId = a.memberId;
  aCookie = a.cookie;
  const b = await account('Beto', 'beto.agenda@club.test');
  bMemberId = b.memberId;
  bCookie = b.cookie;
});

afterAll(async () => {
  await closeDb();
});

describe('scheduling API', () => {
  it('runs the facility → program → enrollment → waitlist → booking → block → attendance flow', async () => {
    const today = getDateKeyInTimeZone(new Date(), TZ);
    const tomorrow = addDaysToDateOnly(today, 1);

    const facilityResponse = await createFacilityPOST(
      req('/api/v1/facilities', adminCookie, 'POST', {
        name: 'Cancha API',
        facilityType: 'court',
        hourlyFeeCents: 6_000_000,
      }),
    );
    expect(facilityResponse.status).toBe(201);
    const facilityId = (await facilityResponse.json()).data.facility.id;
    const facilitiesList = await listFacilitiesGET(req('/api/v1/facilities', aCookie));
    expect(facilitiesList.status).toBe(200);
    expect((await facilitiesList.json()).data.items).toHaveLength(1);

    // Members cannot create programs/facilities.
    const denied = await createProgramPOST(
      req('/api/v1/programs', aCookie, 'POST', {
        kind: 'clinic',
        name: 'No permitido',
        startDate: today,
        endDate: today,
        startTime: '18:00',
        endTime: '19:00',
        capacity: 5,
      }),
    );
    expect(denied.status).toBe(403);

    const programResponse = await createProgramPOST(
      req('/api/v1/programs', adminCookie, 'POST', {
        kind: 'group_class',
        name: 'Clase API',
        facilityId,
        capacity: 1,
        priceCents: 12_000_000,
        billingCadence: 'monthly',
        startDate: today,
        endDate: addDaysToDateOnly(today, 14),
        startTime: '09:00',
        endTime: '10:30',
        waitlistEnabled: true,
        waitlistOfferExpiryHours: 1,
      }),
    );
    expect(programResponse.status).toBe(201);
    const programId = (await programResponse.json()).data.program.id;
    const sessionsResponse = await sessionsGET(
      req(`/api/v1/programs/${programId}/sessions`, adminCookie),
      withParams({ id: programId }),
    );
    expect(sessionsResponse.status).toBe(200);
    const sessions = (await sessionsResponse.json()).data.items;
    expect(sessions).toHaveLength(3);
    const sessionId = sessions[0].id as string;

    // Member A enrolls (201); member B gets 409 and joins the waitlist.
    const enrollA = await enrollPOST(
      req(`/api/v1/programs/${programId}/enrollments`, aCookie, 'POST', {}),
      withParams({ id: programId }),
    );
    expect(enrollA.status).toBe(201);
    const enrollmentAId = (await enrollA.json()).data.enrollment.id;
    const enrollB = await enrollPOST(
      req(`/api/v1/programs/${programId}/enrollments`, bCookie, 'POST', {}),
      withParams({ id: programId }),
    );
    expect(enrollB.status).toBe(409);
    expect((await enrollB.json()).error.code).toBe('CONFLICT');
    const waitB = await waitlistPOST(
      req(`/api/v1/programs/${programId}/waitlist`, bCookie, 'POST', {}),
      withParams({ id: programId }),
    );
    expect(waitB.status).toBe(201);
    const entryBId = (await waitB.json()).data.entry.id;

    // A cancels (offer to B) and B accepts.
    const cancel = await cancelEnrollmentPOST(
      req(`/api/v1/enrollments/${enrollmentAId}/cancel`, aCookie, 'POST', {}),
      withParams({ id: enrollmentAId }),
    );
    expect(cancel.status).toBe(200);
    const accept = await acceptOfferPOST(
      req(`/api/v1/waitlist-entries/${entryBId}/accept`, bCookie, 'POST'),
      withParams({ id: entryBId }),
    );
    expect(accept.status).toBe(200);
    expect((await accept.json()).data.enrollment.memberId).toBe(bMemberId);

    // Member B books the court tomorrow 10:00; a duplicate booking conflicts.
    const startsAt = zonedDateTimeToUtc(tomorrow, '10:00', TZ).toISOString();
    const bookingResponse = await createBookingPOST(
      req('/api/v1/bookings', bCookie, 'POST', {
        kind: 'facility_reservation',
        facilityId,
        startsAt,
        durationMinutes: 60,
      }),
    );
    expect(bookingResponse.status).toBe(201);
    const booking = (await bookingResponse.json()).data.booking;
    expect(booking.priceCents).toBe(6_000_000);
    const duplicate = await createBookingPOST(
      req('/api/v1/bookings', bCookie, 'POST', {
        kind: 'facility_reservation',
        facilityId,
        startsAt,
        durationMinutes: 60,
      }),
    );
    expect(duplicate.status).toBe(409);
    const bookingsB = await listBookingsGET(req('/api/v1/bookings', bCookie));
    expect((await bookingsB.json()).data.items).toHaveLength(1);
    const bookingsA = await listBookingsGET(req('/api/v1/bookings', aCookie));
    expect((await bookingsA.json()).data.items).toHaveLength(0);

    // Calendar: B sees own booking + enrolled session; A sees neither booking nor session.
    const calendarB = await calendarGET(
      req(`/api/v1/calendar?from=${today}&to=${tomorrow}`, bCookie),
    );
    expect(calendarB.status).toBe(200);
    const eventsB = (await calendarB.json()).data.events as Array<{ type: string; id: string }>;
    expect(eventsB.some((e) => e.type === 'booking' && e.id === booking.id)).toBe(true);
    expect(eventsB.some((e) => e.type === 'session' && e.id === sessionId)).toBe(true);
    const calendarA = await calendarGET(
      req(`/api/v1/calendar?from=${today}&to=${tomorrow}`, aCookie),
    );
    const eventsA = (await calendarA.json()).data.events as Array<{ type: string }>;
    expect(eventsA.some((e) => e.type === 'booking')).toBe(false);
    expect(eventsA.some((e) => e.type === 'session')).toBe(false);

    // Staff block overlaps the booked slot → 409; a free slot creates and cancels cleanly.
    const blockedOverlap = await createBlockPOST(
      req('/api/v1/staff-blocks', adminCookie, 'POST', {
        resourceType: 'facility',
        resourceId: facilityId,
        startsAt: zonedDateTimeToUtc(tomorrow, '10:30', TZ).toISOString(),
        endsAt: zonedDateTimeToUtc(tomorrow, '12:00', TZ).toISOString(),
        reason: 'Mantenimiento',
      }),
    );
    expect(blockedOverlap.status).toBe(409);
    const blockResponse = await createBlockPOST(
      req('/api/v1/staff-blocks', adminCookie, 'POST', {
        resourceType: 'facility',
        resourceId: facilityId,
        startsAt: zonedDateTimeToUtc(tomorrow, '16:00', TZ).toISOString(),
        endsAt: zonedDateTimeToUtc(tomorrow, '18:00', TZ).toISOString(),
        reason: 'Feriado API',
      }),
    );
    expect(blockResponse.status).toBe(201);
    const blockId = (await blockResponse.json()).data.block.id;
    const deleted = await deleteBlockDELETE(
      req(`/api/v1/staff-blocks/${blockId}`, adminCookie, 'DELETE'),
      withParams({ id: blockId }),
    );
    expect(deleted.status).toBe(200);

    // Admin marks attendance; members cannot.
    const deniedAttendance = await attendancePOST(
      req(`/api/v1/sessions/${sessionId}/attendance`, aCookie, 'POST', {
        memberId: bMemberId,
        status: 'present',
      }),
      withParams({ id: sessionId }),
    );
    expect(deniedAttendance.status).toBe(403);
    const attendance = await attendancePOST(
      req(`/api/v1/sessions/${sessionId}/attendance`, adminCookie, 'POST', {
        memberId: bMemberId,
        status: 'present',
      }),
      withParams({ id: sessionId }),
    );
    expect(attendance.status).toBe(200);
    expect((await attendance.json()).data.attendance.status).toBe('present');

    // OpenAPI documents the new routes.
    const doc = await (openapiGET() as Response).json();
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/facilities',
        '/api/v1/programs',
        '/api/v1/calendar',
        '/api/v1/sessions/{id}/attendance',
      ]),
    );
    expect(doc.components.schemas.Booking).toBeTruthy();
    void aMemberId;
  });
});
