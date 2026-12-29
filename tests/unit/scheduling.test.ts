import { describe, expect, it } from 'vitest';
import {
  addMinutes,
  buildSessionOccurrences,
  computeBookingPrice,
  datesInRange,
  isLateCancellation,
  isWithinHorizon,
  rangesOverlap,
  weekdayOfDate,
} from '@/modules/scheduling/recurrence';
import {
  calendarQuerySchema,
  createBookingSchema,
  createFacilitySchema,
  createProgramSchema,
  createStaffBlockSchema,
  markAttendanceSchema,
} from '@/modules/scheduling/validation';

const TZ = 'America/Bogota'; // UTC-5, no DST in v1

describe('scheduling recurrence helpers', () => {
  it('computes weekdays for calendar dates', () => {
    expect(weekdayOfDate('2026-01-05')).toBe(1); // Monday
    expect(weekdayOfDate('2026-01-10')).toBe(6); // Saturday
    expect(weekdayOfDate('2026-01-11')).toBe(0); // Sunday
  });

  it('enumerates inclusive calendar date ranges', () => {
    expect(datesInRange('2026-01-30', '2026-02-02')).toEqual([
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
    ]);
    expect(datesInRange('2026-03-01', '2026-03-01')).toEqual(['2026-03-01']);
  });

  it('materializes weekly group class sessions on the recurrence weekday', () => {
    const occurrences = buildSessionOccurrences({
      kind: 'group_class',
      startDate: '2026-01-05', // Monday
      endDate: '2026-01-25', // Sunday
      recurrenceWeekday: 1,
      startTime: '09:00',
      endTime: '10:30',
      timeZone: TZ,
    });
    expect(occurrences.map((o) => o.startsAt.toISOString())).toEqual([
      '2026-01-05T14:00:00.000Z',
      '2026-01-12T14:00:00.000Z',
      '2026-01-19T14:00:00.000Z',
    ]);
    expect(
      occurrences.every((o) => o.endsAt.getTime() - o.startsAt.getTime() === 90 * 60_000),
    ).toBe(true);

    // Defaults to the weekday of the start date when none is given.
    const defaulted = buildSessionOccurrences({
      kind: 'group_class',
      startDate: '2026-01-06', // Tuesday
      endDate: '2026-01-20',
      recurrenceWeekday: null,
      startTime: '18:00',
      endTime: '19:00',
      timeZone: TZ,
    });
    expect(defaulted.map((o) => o.startsAt.toISOString())).toEqual([
      '2026-01-06T23:00:00.000Z',
      '2026-01-13T23:00:00.000Z',
      '2026-01-20T23:00:00.000Z',
    ]);
  });

  it('skips weekday mismatch, dates outside the range and invalid times', () => {
    expect(
      buildSessionOccurrences({
        kind: 'group_class',
        startDate: '2026-01-05',
        endDate: '2026-01-07', // Mon-Wed
        recurrenceWeekday: 5, // Friday
        startTime: '09:00',
        endTime: '10:00',
        timeZone: TZ,
      }),
    ).toEqual([]);
    expect(
      buildSessionOccurrences({
        kind: 'group_class',
        startDate: '2026-01-05',
        endDate: null,
        recurrenceWeekday: 1,
        startTime: '09:00',
        endTime: '10:00',
        timeZone: TZ,
      }),
    ).toEqual([]);
    expect(
      buildSessionOccurrences({
        kind: 'group_class',
        startDate: '2026-01-05',
        endDate: '2026-01-26',
        recurrenceWeekday: 1,
        startTime: '10:00',
        endTime: '09:00',
        timeZone: TZ,
      }),
    ).toEqual([]);
  });

  it('materializes daily sessions for clinics, camps and events and none for templates', () => {
    const camp = buildSessionOccurrences({
      kind: 'camp',
      startDate: '2026-06-29',
      endDate: '2026-07-01',
      recurrenceWeekday: null,
      startTime: '08:00',
      endTime: '12:00',
      timeZone: TZ,
    });
    expect(camp).toHaveLength(3);
    expect(camp[2]!.startsAt.toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(
      buildSessionOccurrences({
        kind: 'private_lesson',
        startDate: '2026-06-29',
        endDate: '2026-07-01',
        recurrenceWeekday: null,
        startTime: '08:00',
        endTime: '09:00',
        timeZone: TZ,
      }),
    ).toEqual([]);
    expect(
      buildSessionOccurrences({
        kind: 'facility_reservation',
        startDate: '2026-06-29',
        endDate: '2026-06-29',
        recurrenceWeekday: null,
        startTime: '08:00',
        endTime: '09:00',
        timeZone: TZ,
      }),
    ).toEqual([]);
  });
});

describe('scheduling rules', () => {
  const base = new Date('2026-03-10T10:00:00.000Z');

  it('detects half-open interval overlaps', () => {
    expect(
      rangesOverlap(base, addMinutes(base, 60), addMinutes(base, 30), addMinutes(base, 90)),
    ).toBe(true);
    // Back-to-back slots do not overlap.
    expect(
      rangesOverlap(base, addMinutes(base, 60), addMinutes(base, 60), addMinutes(base, 120)),
    ).toBe(false);
    expect(
      rangesOverlap(base, addMinutes(base, 60), addMinutes(base, -60), addMinutes(base, -1)),
    ).toBe(false);
  });

  it('checks booking horizon inclusively and rejects past dates', () => {
    expect(isWithinHorizon('2026-03-10', '2026-03-10', 14)).toBe(true);
    expect(isWithinHorizon('2026-03-24', '2026-03-10', 14)).toBe(true);
    expect(isWithinHorizon('2026-03-25', '2026-03-10', 14)).toBe(false);
    expect(isWithinHorizon('2026-03-09', '2026-03-10', 14)).toBe(false);
    expect(isWithinHorizon('2026-03-10', '2026-03-10', 0)).toBe(true);
    expect(isWithinHorizon('2026-03-11', '2026-03-10', 0)).toBe(false);
  });

  it('flags cancellation inside the window as late', () => {
    const startsAt = new Date('2026-03-10T15:00:00.000Z');
    const windowHours = 24;
    // Exactly 24h before is not late (strictly inside the window is late).
    expect(isLateCancellation(startsAt, new Date('2026-03-09T15:00:00.000Z'), windowHours)).toBe(
      false,
    );
    expect(isLateCancellation(startsAt, new Date('2026-03-09T15:00:01.000Z'), windowHours)).toBe(
      true,
    );
    expect(isLateCancellation(startsAt, new Date('2026-03-10T15:30:00.000Z'), windowHours)).toBe(
      true,
    );
    expect(isLateCancellation(startsAt, new Date('2026-03-09T14:00:00.000Z'), 0)).toBe(false);
  });

  it('snapshots booking prices', () => {
    expect(
      computeBookingPrice({
        kind: 'private_lesson',
        programPriceCents: 5_000_000,
        hourlyFeeCents: 9_999_999,
        durationMinutes: 30,
      }),
    ).toBe(5_000_000);
    expect(
      computeBookingPrice({
        kind: 'facility_reservation',
        programPriceCents: null,
        hourlyFeeCents: 6_000_000,
        durationMinutes: 90,
      }),
    ).toBe(9_000_000);
    expect(
      computeBookingPrice({
        kind: 'facility_reservation',
        programPriceCents: null,
        hourlyFeeCents: 0,
        durationMinutes: 60,
      }),
    ).toBe(0);
  });
});

describe('scheduling validation schemas', () => {
  it('validates facilities', () => {
    const facility = createFacilitySchema.parse({
      name: 'Cancha 1',
      facilityType: 'court',
      hourlyFeeCents: 6_000_000,
    });
    expect(facility).toMatchObject({ sportKey: 'tennis', indoor: false, active: true });
    expect(createFacilitySchema.safeParse({ name: 'X' }).success).toBe(false);
    expect(createFacilitySchema.safeParse({ name: 'Cancha', hourlyFeeCents: -1 }).success).toBe(
      false,
    );
  });

  it('requires complete scheduling rules for session-based programs', () => {
    const groupClass = {
      name: 'Clase adultos',
      kind: 'group_class',
      startDate: '2026-01-05',
      endDate: '2026-02-23',
      startTime: '09:00',
      endTime: '10:00',
      capacity: 6,
      priceCents: 12_000_000,
    };
    expect(createProgramSchema.safeParse(groupClass).success).toBe(true);
    expect(createProgramSchema.safeParse({ ...groupClass, endDate: null }).success).toBe(false);
    expect(createProgramSchema.safeParse({ ...groupClass, capacity: null }).success).toBe(false);
    expect(createProgramSchema.safeParse({ ...groupClass, startTime: null }).success).toBe(false);
    expect(createProgramSchema.safeParse({ ...groupClass, endTime: '08:00' }).success).toBe(false);
    expect(createProgramSchema.safeParse({ ...groupClass, endDate: '2026-01-01' }).success).toBe(
      false,
    );
    // Private lesson templates do not need recurrence fields.
    expect(
      createProgramSchema.safeParse({
        name: 'Clase privada',
        kind: 'private_lesson',
        startDate: '2026-01-05',
        priceCents: 8_000_000,
      }).success,
    ).toBe(true);
  });

  it('validates bookings, staff blocks and calendar ranges', () => {
    const startsAt = '2026-04-01T15:00:00.000Z';
    expect(createBookingSchema.safeParse({ kind: 'private_lesson', startsAt }).success).toBe(false);
    expect(
      createBookingSchema.safeParse({
        kind: 'private_lesson',
        programId: '11111111-1111-4111-8111-111111111111',
        startsAt,
      }).success,
    ).toBe(true);
    expect(createBookingSchema.safeParse({ kind: 'facility_reservation', startsAt }).success).toBe(
      false,
    );
    expect(
      createBookingSchema.safeParse({
        kind: 'facility_reservation',
        facilityId: '22222222-2222-4222-8222-222222222222',
        startsAt,
        durationMinutes: 90,
      }).success,
    ).toBe(true);
    expect(
      createStaffBlockSchema.safeParse({
        resourceType: 'facility',
        resourceId: 'not-a-uuid',
        startsAt,
        endsAt: '2026-04-01T18:00:00.000Z',
        reason: 'Mantenimiento',
      }).success,
    ).toBe(false);
    expect(
      createStaffBlockSchema.safeParse({
        resourceType: 'coach',
        resourceId: 'coach-user-id',
        startsAt,
        endsAt: '2026-04-01T14:00:00.000Z',
        reason: 'Vacaciones',
      }).success,
    ).toBe(false);
    expect(calendarQuerySchema.safeParse({ from: '2026-04-10', to: '2026-04-01' }).success).toBe(
      false,
    );
    expect(calendarQuerySchema.safeParse({ from: '2026-01-01', to: '2026-04-01' }).success).toBe(
      false,
    );
    expect(markAttendanceSchema.safeParse({ memberId: 'x', status: 'present' }).success).toBe(
      false,
    );
  });
});
