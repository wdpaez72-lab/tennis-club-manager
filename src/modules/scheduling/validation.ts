import { z } from 'zod';
import { isUuid, isValidDateOnly } from '@/lib/validation';
import { MAX_AMOUNT_MINOR } from '@/modules/memberships/validation';
import { isValidTimeHHMM } from './recurrence';

export const FACILITY_TYPES = ['court', 'field', 'track', 'room', 'other'] as const;
export type FacilityType = (typeof FACILITY_TYPES)[number];

export const PROGRAM_KINDS = [
  'group_class',
  'clinic',
  'camp',
  'event',
  'private_lesson',
  'facility_reservation',
] as const;
export type ProgramKind = (typeof PROGRAM_KINDS)[number];

export const SESSION_BASED_KINDS: readonly ProgramKind[] = [
  'group_class',
  'clinic',
  'camp',
  'event',
];

export const BILLING_CADENCES = ['one_time', 'monthly', 'term', 'package'] as const;
export type BillingCadence = (typeof BILLING_CADENCES)[number];

export const BOOKING_KINDS = ['private_lesson', 'facility_reservation'] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_STATUSES = ['scheduled', 'cancelled', 'completed', 'no_show'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const STAFF_BLOCK_RESOURCE_TYPES = ['facility', 'coach'] as const;
export type StaffBlockResourceType = (typeof STAFF_BLOCK_RESOURCE_TYPES)[number];

export const MAX_SESSION_RANGE_DAYS = 366;

const emptyToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
};

function optionalText(max: number, message: string) {
  return z.preprocess(emptyToNull, z.string().max(max, message).nullable());
}

function requiredText(min: number, max: number, requiredMessage: string, maxMessage: string) {
  return z.string({ error: requiredMessage }).trim().min(min, requiredMessage).max(max, maxMessage);
}

function uuidField(message: string) {
  return z.string({ error: message }).trim().refine(isUuid, message);
}

function optionalUuid(message: string) {
  return z.preprocess(emptyToNull, uuidField(message).nullable());
}

function dateOnlyField(message: string) {
  return z.string({ error: message }).trim().refine(isValidDateOnly, message);
}

const optionalDateOnlyField = (message: string) =>
  z.preprocess(emptyToNull, dateOnlyField(message).nullable());

const optionalTimeField = (message: string) =>
  z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .refine((value) => isValidTimeHHMM(value), message)
      .nullable(),
  );

const centsField = (message: string) =>
  z
    .number({ error: message })
    .int('El monto debe expresarse en unidades menores enteras (centavos).')
    .min(0, 'El monto no puede ser negativo.')
    .max(MAX_AMOUNT_MINOR, 'El monto supera el máximo permitido.');

const optionalInteger = (
  message: string,
  min: number,
  max: number,
  minMessage: string,
  maxMessage: string,
) =>
  z.preprocess(
    emptyToNull,
    z.number({ error: message }).int(message).min(min, minMessage).max(max, maxMessage).nullable(),
  );

const isoDateTimeField = (message: string) =>
  z
    .string({ error: message })
    .trim()
    .refine((value) => !Number.isNaN(Date.parse(value)), message);

// ---------------------------------------------------------------------------
// Facilities
// ---------------------------------------------------------------------------

const facilityFields = {
  name: requiredText(
    2,
    100,
    'Ingresa el nombre de la instalación.',
    'El nombre es demasiado largo.',
  ),
  sportKey: z.string().trim().min(2).max(40).default('tennis'),
  facilityType: z.enum(FACILITY_TYPES, { error: 'Selecciona un tipo de instalación válido.' }),
  surface: optionalText(80, 'La superficie es demasiado larga.'),
  indoor: z.boolean(),
  hourlyFeeCents: centsField('Ingresa una tarifa por hora válida.'),
  active: z.boolean(),
  notes: optionalText(500, 'Las notas son demasiado largas.'),
};

export const createFacilitySchema = z.object({
  name: facilityFields.name,
  sportKey: facilityFields.sportKey,
  facilityType: facilityFields.facilityType.default('court'),
  surface: facilityFields.surface.default(null),
  indoor: facilityFields.indoor.default(false),
  hourlyFeeCents: facilityFields.hourlyFeeCents.default(0),
  active: facilityFields.active.default(true),
  notes: facilityFields.notes.default(null),
});
export type CreateFacilityInput = z.input<typeof createFacilitySchema>;
export type CreateFacilityData = z.output<typeof createFacilitySchema>;

export const updateFacilitySchema = z.object({
  name: facilityFields.name.optional(),
  facilityType: facilityFields.facilityType.optional(),
  surface: facilityFields.surface.optional(),
  indoor: facilityFields.indoor.optional(),
  hourlyFeeCents: facilityFields.hourlyFeeCents.optional(),
  active: facilityFields.active.optional(),
  notes: facilityFields.notes.optional(),
});
export type UpdateFacilityInput = z.input<typeof updateFacilitySchema>;

export const LIST_STATUSES = ['active', 'archived', 'all'] as const;
export type ListStatus = (typeof LIST_STATUSES)[number];

export const listFacilitiesQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(LIST_STATUSES).optional(),
});

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

const programFields = {
  kind: z.enum(PROGRAM_KINDS, { error: 'Selecciona un tipo de programa válido.' }),
  sportKey: z.string().trim().min(2).max(40),
  name: requiredText(2, 120, 'Ingresa el nombre del programa.', 'El nombre es demasiado largo.'),
  description: optionalText(1500, 'La descripción es demasiado larga.'),
  coachUserId: z.preprocess(emptyToNull, z.string().trim().max(64).nullable()),
  facilityId: optionalUuid('Selecciona una instalación válida.'),
  capacity: optionalInteger(
    'Ingresa una capacidad válida.',
    1,
    1000,
    'La capacidad debe ser al menos 1.',
    'La capacidad máxima es 1000.',
  ),
  priceCents: centsField('Ingresa un precio válido.'),
  billingCadence: z.enum(BILLING_CADENCES, { error: 'Selecciona una modalidad de cobro válida.' }),
  startDate: dateOnlyField('Ingresa una fecha de inicio válida (AAAA-MM-DD).'),
  endDate: optionalDateOnlyField('Ingresa una fecha de fin válida (AAAA-MM-DD).'),
  recurrenceWeekday: optionalInteger(
    'Selecciona un día de la semana válido.',
    0,
    6,
    'El día de la semana debe estar entre 0 y 6.',
    'El día de la semana debe estar entre 0 y 6.',
  ),
  startTime: optionalTimeField('Ingresa una hora de inicio válida (HH:MM).'),
  endTime: optionalTimeField('Ingresa una hora de fin válida (HH:MM).'),
  bookingHorizonDays: optionalInteger(
    'Ingresa un horizonte de reserva válido.',
    0,
    365,
    'El horizonte mínimo es 0 días.',
    'El horizonte máximo es 365 días.',
  ),
  cancellationWindowHours: optionalInteger(
    'Ingresa una ventana de cancelación válida.',
    0,
    720,
    'La ventana mínima es 0 horas.',
    'La ventana máxima es 720 horas.',
  ),
  waitlistEnabled: z.boolean(),
  waitlistOfferExpiryHours: optionalInteger(
    'Ingresa una vigencia de oferta válida.',
    1,
    720,
    'La vigencia mínima es 1 hora.',
    'La vigencia máxima es 720 horas.',
  ),
  active: z.boolean(),
};

function refineProgram(
  value: {
    kind?: ProgramKind;
    startDate?: string;
    endDate?: string | null;
    recurrenceWeekday?: number | null;
    startTime?: string | null;
    endTime?: string | null;
    capacity?: number | null;
    waitlistOfferExpiryHours?: number | null;
  },
  ctx: z.RefinementCtx,
) {
  if (value.startDate && value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'La fecha de fin no puede ser anterior a la fecha de inicio.',
    });
  }
  if (value.startTime && value.endTime && value.endTime <= value.startTime) {
    ctx.addIssue({
      code: 'custom',
      path: ['endTime'],
      message: 'La hora de fin debe ser posterior a la hora de inicio.',
    });
  }
  if (value.kind && SESSION_BASED_KINDS.includes(value.kind)) {
    if (value.kind === 'group_class' && value.endDate === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'Una clase grupal necesita fecha de fin para generar las sesiones.',
      });
    }
    if (value.startDate && value.endDate) {
      const days =
        (Date.parse(`${value.endDate}T00:00:00Z`) - Date.parse(`${value.startDate}T00:00:00Z`)) /
        86_400_000;
      if (days > MAX_SESSION_RANGE_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['endDate'],
          message: `El rango de sesiones no puede superar ${MAX_SESSION_RANGE_DAYS} días.`,
        });
      }
    }
  }
  if (value.kind === 'group_class' && value.recurrenceWeekday === null) {
    // Allowed: the service defaults to the weekday of startDate.
  }
}

export const createProgramSchema = z
  .object({
    kind: programFields.kind.default('group_class'),
    sportKey: programFields.sportKey.default('tennis'),
    name: programFields.name,
    description: programFields.description.default(null),
    coachUserId: programFields.coachUserId.default(null),
    facilityId: programFields.facilityId.default(null),
    capacity: programFields.capacity.default(null),
    priceCents: programFields.priceCents.default(0),
    billingCadence: programFields.billingCadence.default('one_time'),
    startDate: programFields.startDate,
    endDate: programFields.endDate.default(null),
    recurrenceWeekday: programFields.recurrenceWeekday.default(null),
    startTime: programFields.startTime.default(null),
    endTime: programFields.endTime.default(null),
    bookingHorizonDays: programFields.bookingHorizonDays.default(null),
    cancellationWindowHours: programFields.cancellationWindowHours.default(null),
    waitlistEnabled: programFields.waitlistEnabled.default(true),
    waitlistOfferExpiryHours: programFields.waitlistOfferExpiryHours.default(null),
    active: programFields.active.default(true),
  })
  .superRefine((value, ctx) => {
    refineProgram(value, ctx);
    if (SESSION_BASED_KINDS.includes(value.kind)) {
      if (!value.startTime) {
        ctx.addIssue({
          code: 'custom',
          path: ['startTime'],
          message: 'Ingresa la hora de inicio.',
        });
      }
      if (!value.endTime) {
        ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'Ingresa la hora de fin.' });
      }
      if (value.capacity === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['capacity'],
          message: 'Define la capacidad del programa.',
        });
      }
    }
  });
export type CreateProgramInput = z.input<typeof createProgramSchema>;
export type CreateProgramData = z.output<typeof createProgramSchema>;

export const updateProgramSchema = z
  .object({
    kind: programFields.kind.optional(),
    name: programFields.name.optional(),
    description: programFields.description.optional(),
    coachUserId: programFields.coachUserId.optional(),
    facilityId: programFields.facilityId.optional(),
    capacity: programFields.capacity.optional(),
    priceCents: programFields.priceCents.optional(),
    billingCadence: programFields.billingCadence.optional(),
    startDate: programFields.startDate.optional(),
    endDate: programFields.endDate.optional(),
    recurrenceWeekday: programFields.recurrenceWeekday.optional(),
    startTime: programFields.startTime.optional(),
    endTime: programFields.endTime.optional(),
    bookingHorizonDays: programFields.bookingHorizonDays.optional(),
    cancellationWindowHours: programFields.cancellationWindowHours.optional(),
    waitlistEnabled: programFields.waitlistEnabled.optional(),
    waitlistOfferExpiryHours: programFields.waitlistOfferExpiryHours.optional(),
    active: programFields.active.optional(),
  })
  .superRefine((value, ctx) => refineProgram(value, ctx));
export type UpdateProgramInput = z.input<typeof updateProgramSchema>;
export type UpdateProgramData = z.output<typeof updateProgramSchema>;

export const listProgramsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  kind: z.enum(PROGRAM_KINDS).optional(),
  status: z.enum(LIST_STATUSES).optional(),
});

// ---------------------------------------------------------------------------
// Enrollments & waitlist
// ---------------------------------------------------------------------------

const overrideReasonField = optionalText(300, 'La justificación es demasiado larga.');

export const enrollSchema = z.object({
  programId: uuidField('Selecciona un programa válido.'),
  memberId: optionalUuid('Selecciona un miembro válido.').optional(),
  overrideReason: overrideReasonField.default(null),
});
export type EnrollInput = z.input<typeof enrollSchema>;

export const joinWaitlistSchema = z.object({
  programId: uuidField('Selecciona un programa válido.'),
  memberId: optionalUuid('Selecciona un miembro válido.').optional(),
});
export type JoinWaitlistInput = z.input<typeof joinWaitlistSchema>;

export const cancelEnrollmentSchema = z.object({
  reason: optionalText(300, 'La razón es demasiado larga.').optional(),
  overrideReason: overrideReasonField.optional(),
});

// ---------------------------------------------------------------------------
// Bookings & staff blocks
// ---------------------------------------------------------------------------

export const createBookingSchema = z
  .object({
    kind: z.enum(BOOKING_KINDS, { error: 'Selecciona un tipo de reserva válido.' }),
    memberId: optionalUuid('Selecciona un miembro válido.').optional(),
    programId: optionalUuid('Selecciona un programa válido.').optional(),
    facilityId: optionalUuid('Selecciona una instalación válida.').optional(),
    coachUserId: z.preprocess(emptyToNull, z.string().trim().max(64).nullable()).default(null),
    startsAt: isoDateTimeField('Ingresa una fecha y hora de inicio válidas.'),
    durationMinutes: z
      .number({ error: 'Ingresa una duración válida.' })
      .int('La duración debe ser un número entero de minutos.')
      .min(15, 'La duración mínima es 15 minutos.')
      .max(480, 'La duración máxima es 480 minutos.')
      .default(60),
    notes: optionalText(500, 'Las notas son demasiado largas.').default(null),
    overrideReason: overrideReasonField.default(null),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'private_lesson' && !value.programId) {
      ctx.addIssue({
        code: 'custom',
        path: ['programId'],
        message: 'Selecciona el programa de clase privada.',
      });
    }
    if (value.kind === 'facility_reservation' && !value.facilityId) {
      ctx.addIssue({
        code: 'custom',
        path: ['facilityId'],
        message: 'Selecciona la instalación a reservar.',
      });
    }
  });
export type CreateBookingInput = z.input<typeof createBookingSchema>;
export type CreateBookingData = z.output<typeof createBookingSchema>;

export const listBookingsQuerySchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.').optional(),
  facilityId: uuidField('Selecciona una instalación válida.').optional(),
  coachUserId: z.string().trim().max(64).optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  from: dateOnlyField('Ingresa una fecha inicial válida.').optional(),
  to: dateOnlyField('Ingresa una fecha final válida.').optional(),
});
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;

export const cancelBookingSchema = z.object({
  reason: optionalText(300, 'La razón es demasiado larga.').optional(),
  overrideReason: overrideReasonField.optional(),
});

export const createStaffBlockSchema = z
  .object({
    resourceType: z.enum(STAFF_BLOCK_RESOURCE_TYPES, {
      error: 'Selecciona si bloqueas una instalación o un entrenador.',
    }),
    resourceId: z
      .string({ error: 'Selecciona el recurso a bloquear.' })
      .trim()
      .min(1, 'Selecciona el recurso a bloquear.'),
    startsAt: isoDateTimeField('Ingresa una fecha y hora de inicio válidas.'),
    endsAt: isoDateTimeField('Ingresa una fecha y hora de fin válidas.'),
    reason: requiredText(3, 300, 'Ingresa la razón del bloqueo.', 'La razón es demasiado larga.'),
  })
  .superRefine((value, ctx) => {
    if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'La hora de fin debe ser posterior a la hora de inicio.',
      });
    }
    if (value.resourceType === 'facility' && !isUuid(value.resourceId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['resourceId'],
        message: 'Selecciona una instalación válida.',
      });
    }
  });
export type CreateStaffBlockInput = z.input<typeof createStaffBlockSchema>;

export const listStaffBlocksQuerySchema = z.object({
  from: dateOnlyField('Ingresa una fecha inicial válida.').optional(),
  to: dateOnlyField('Ingresa una fecha final válida.').optional(),
  resourceType: z.enum(STAFF_BLOCK_RESOURCE_TYPES).optional(),
});

// ---------------------------------------------------------------------------
// Attendance & calendar
// ---------------------------------------------------------------------------

export const markAttendanceSchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.'),
  status: z.enum(ATTENDANCE_STATUSES, { error: 'Selecciona un estado de asistencia válido.' }),
});
export type MarkAttendanceInput = z.input<typeof markAttendanceSchema>;

export const calendarQuerySchema = z
  .object({
    from: dateOnlyField('Ingresa una fecha inicial válida.').optional(),
    to: dateOnlyField('Ingresa una fecha final válida.').optional(),
    facilityId: uuidField('Selecciona una instalación válida.').optional(),
    coachUserId: z.string().trim().max(64).optional(),
    programId: uuidField('Selecciona un programa válido.').optional(),
    memberId: uuidField('Selecciona un miembro válido.').optional(),
    kind: z.enum(['session', 'booking', 'staff_block']).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.from && value.to && value.to < value.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'La fecha final no puede ser anterior a la inicial.',
      });
    }
    if (value.from && value.to) {
      const days =
        (Date.parse(`${value.to}T00:00:00Z`) - Date.parse(`${value.from}T00:00:00Z`)) / 86_400_000;
      if (days > 62) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: 'El rango del calendario no puede superar 62 días.',
        });
      }
    }
  });
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;
