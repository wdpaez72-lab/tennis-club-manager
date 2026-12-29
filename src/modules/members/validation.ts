import { z } from 'zod';
import { isValidDateOnly } from '@/lib/validation';

/** Age at which a member stops being a junior and becomes an adult. */
export const ADULT_AGE = 18;

export const MEMBER_STATUSES = ['active', 'inactive'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const MEMBER_CATEGORIES = ['adult', 'junior'] as const;
export type MemberCategory = (typeof MEMBER_CATEGORIES)[number];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Parse a validated `YYYY-MM-DD` date into its calendar parts. */
export function parseDateOnly(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split('-').map(Number);
  return { year: year!, month: month!, day: day! };
}

function formatDateOnly(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Shift a calendar day by whole years, clamping Feb 29 in non-leap years. */
export function shiftDateOnlyYears(date: string, years: number): string {
  const { year, month, day } = parseDateOnly(date);
  const targetYear = year + years;
  const clampedDay = Math.min(day, daysInMonth(targetYear, month));
  return formatDateOnly(targetYear, month, clampedDay);
}

/**
 * Completed years of age on `onDate` (both `YYYY-MM-DD` calendar days).
 * Pure calendar arithmetic: no timezone or server-local clock involved.
 */
export function calculateAge(birthDate: string, onDate: string): number {
  const birth = parseDateOnly(birthDate);
  const on = parseDateOnly(onDate);
  let age = on.year - birth.year;
  if (on.month < birth.month || (on.month === birth.month && on.day < birth.day)) {
    age -= 1;
  }
  return age;
}

/** A member is a junior until the day they turn 18 (inclusive birthday). */
export function memberCategory(birthDate: string, onDate: string): MemberCategory {
  return calculateAge(birthDate, onDate) >= ADULT_AGE ? 'adult' : 'junior';
}

/**
 * Latest birth date that is already an adult on `onDate`. Members born on or
 * before this day are adults; later dates are juniors. Used for SQL filters so
 * list queries and JS validation agree on the same calendar rule.
 */
export function adultCutoffDate(onDate: string): string {
  return shiftDateOnlyYears(onDate, -ADULT_AGE);
}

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

function optionalEmail() {
  return z.preprocess(
    (value) => {
      const normalized = emptyToNull(value);
      return typeof normalized === 'string' ? normalized.toLowerCase() : normalized;
    },
    z.union([z.email('Ingresa un correo electrónico válido.').max(254), z.null()]),
  );
}

const requiredText = (min: number, max: number, requiredMessage: string, maxMessage: string) =>
  z.string({ error: requiredMessage }).trim().min(min, requiredMessage).max(max, maxMessage);

const dateOnlyField = (message: string) =>
  z.string({ error: message }).trim().refine(isValidDateOnly, message);

const birthDateField = dateOnlyField('Ingresa una fecha de nacimiento válida (AAAA-MM-DD).').refine(
  (value) => value >= '1900-01-01' && value <= '2100-12-31',
  'La fecha de nacimiento está fuera de rango.',
);

const joinedAtField = dateOnlyField('Ingresa una fecha de ingreso válida (AAAA-MM-DD).');

const memberFields = {
  firstName: requiredText(1, 80, 'Ingresa el nombre.', 'El nombre es demasiado largo.'),
  lastName: requiredText(1, 80, 'Ingresa el apellido.', 'El apellido es demasiado largo.'),
  birthDate: birthDateField,
  documentType: optionalText(30, 'El tipo de documento es demasiado largo.'),
  documentNumber: z.preprocess((value) => {
    const normalized = emptyToNull(value);
    return typeof normalized === 'string' ? normalized.toUpperCase() : normalized;
  }, z.string().max(40, 'El número de documento es demasiado largo.').nullable()),
  email: optionalEmail(),
  phone: optionalText(40, 'El teléfono es demasiado largo.'),
  address: optionalText(200, 'La dirección es demasiado larga.'),
  emergencyContactName: optionalText(120, 'El nombre del contacto es demasiado largo.'),
  emergencyContactPhone: optionalText(40, 'El teléfono de emergencia es demasiado largo.'),
  medicalNotes: optionalText(2000, 'Las notas médicas son demasiado largas.'),
  notes: optionalText(2000, 'Las notas internas son demasiado largas.'),
  status: z.enum(MEMBER_STATUSES, { error: 'Selecciona un estado válido.' }),
  joinedAt: joinedAtField,
};

/** Full payload accepted when staff create a member (API + server actions). */
export const createMemberSchema = z.object({
  firstName: memberFields.firstName,
  lastName: memberFields.lastName,
  birthDate: memberFields.birthDate,
  documentType: memberFields.documentType.default(null),
  documentNumber: memberFields.documentNumber.default(null),
  email: memberFields.email.default(null),
  phone: memberFields.phone.default(null),
  address: memberFields.address.default(null),
  emergencyContactName: memberFields.emergencyContactName.default(null),
  emergencyContactPhone: memberFields.emergencyContactPhone.default(null),
  medicalNotes: memberFields.medicalNotes.default(null),
  notes: memberFields.notes.default(null),
  status: memberFields.status.default('active'),
  joinedAt: memberFields.joinedAt.optional(),
});
export type CreateMemberInput = z.input<typeof createMemberSchema>;
export type CreateMemberData = z.output<typeof createMemberSchema>;

/** Partial payload accepted when staff edit a member. `null` clears optional fields. */
export const updateMemberSchema = z.object({
  firstName: memberFields.firstName.optional(),
  lastName: memberFields.lastName.optional(),
  birthDate: memberFields.birthDate.optional(),
  documentType: memberFields.documentType.optional(),
  documentNumber: memberFields.documentNumber.optional(),
  email: memberFields.email.optional(),
  phone: memberFields.phone.optional(),
  address: memberFields.address.optional(),
  emergencyContactName: memberFields.emergencyContactName.optional(),
  emergencyContactPhone: memberFields.emergencyContactPhone.optional(),
  medicalNotes: memberFields.medicalNotes.optional(),
  notes: memberFields.notes.optional(),
  status: memberFields.status.optional(),
  joinedAt: memberFields.joinedAt.optional(),
});
export type UpdateMemberInput = z.input<typeof updateMemberSchema>;
export type UpdateMemberData = z.output<typeof updateMemberSchema>;

/** Filters accepted by the member list (staff) and the API. */
export const listMembersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
  category: z.enum(MEMBER_CATEGORIES).optional(),
});
export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;

const relationshipField = requiredText(
  2,
  60,
  'Ingresa el parentesco o relación (mínimo 2 caracteres).',
  'El parentesco es demasiado largo.',
);

/**
 * Link a guardian to a junior member. Either an existing user account
 * (`guardianUserId`) or an email for a pending guardian (`guardianEmail`) is
 * required, never both.
 */
export const linkGuardianSchema = z
  .object({
    // Better Auth user ids are opaque strings (not UUIDs): only length is checked.
    guardianUserId: z
      .preprocess(
        emptyToNull,
        z.string().trim().max(64, 'Selecciona un acudiente válido.').nullable(),
      )
      .optional(),
    guardianEmail: z
      .preprocess(
        (value) => {
          const normalized = emptyToNull(value);
          return typeof normalized === 'string' ? normalized.toLowerCase() : normalized;
        },
        z.union([z.email('Ingresa un correo electrónico válido.').max(254), z.null()]),
      )
      .optional(),
    relationship: relationshipField,
  })
  .superRefine((value, ctx) => {
    if (!value.guardianUserId && !value.guardianEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['guardianUserId'],
        message: 'Selecciona un acudiente o ingresa su correo electrónico.',
      });
    }
    if (value.guardianUserId && value.guardianEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['guardianEmail'],
        message: 'Elige un acudiente existente o un correo, no ambos.',
      });
    }
  });
export type LinkGuardianInput = z.input<typeof linkGuardianSchema>;
export type LinkGuardianData = z.output<typeof linkGuardianSchema>;
