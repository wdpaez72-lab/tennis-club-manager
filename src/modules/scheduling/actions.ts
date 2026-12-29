'use server';

import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { ZodError } from 'zod';
import { redirect } from '@/i18n/navigation';
import type { FormActionState } from '@/lib/action-state';
import { isAppError } from '@/lib/errors';
import { zonedDateTimeToUtc } from '@/lib/dates';
import { parseMajorAmountToMinor } from '@/lib/money';
import { isValidDateOnly } from '@/lib/validation';
import { zodFieldErrors } from '@/lib/zod-errors';
import { requireOrgContext } from '@/modules/organizations/context';
import { cancelBooking, createBooking, createStaffBlock, cancelStaffBlock } from './bookings';
import { markAttendance } from './attendance';
import {
  acceptWaitlistOffer,
  cancelEnrollment,
  enrollMember,
  joinWaitlist,
  leaveWaitlist,
} from './enrollments';
import { createFacility, setFacilityActive, updateFacility } from './facilities';
import { createProgram, setProgramActive, updateProgram } from './programs';
import {
  cancelEnrollmentSchema,
  createBookingSchema,
  createFacilitySchema,
  createProgramSchema,
  createStaffBlockSchema,
  markAttendanceSchema,
  updateFacilitySchema,
  updateProgramSchema,
} from './validation';

function actionError(error: unknown, fallback: string): FormActionState {
  if (error instanceof ZodError) {
    return {
      status: 'error',
      message: 'Revisa los campos marcados.',
      fieldErrors: zodFieldErrors(error),
    };
  }
  if (isAppError(error)) {
    const fieldErrors: Record<string, string> = {};
    if (Array.isArray(error.details)) {
      for (const item of error.details) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { path?: unknown }).path === 'string' &&
          typeof (item as { message?: unknown }).message === 'string'
        ) {
          const path = (item as { path: string }).path;
          if (path && !fieldErrors[path]) fieldErrors[path] = (item as { message: string }).message;
        }
      }
    }
    return {
      status: 'error',
      message: error.message,
      code: error.code,
      fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
    };
  }
  console.error('[scheduling] Unexpected action error', error);
  return { status: 'error', message: fallback };
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function optionalText(formData: FormData, key: string): string | null {
  const value = text(formData, key).trim();
  return value === '' ? null : value;
}

function checkbox(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === 'on' || value === 'true' || value === '1';
}

function optionalInt(formData: FormData, key: string): number | null {
  const raw = text(formData, key).trim();
  if (raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function amountFromForm(formData: FormData, key: string, currency: string): number | null {
  const raw = text(formData, key).trim();
  if (raw === '') return null;
  return parseMajorAmountToMinor(raw, currency);
}

function revalidateScheduling(programId?: string | null, memberId?: string | null): void {
  revalidatePath('/calendar');
  revalidatePath('/bookings');
  revalidatePath('/programs');
  revalidatePath('/classes');
  revalidatePath('/facilities');
  revalidatePath('/dashboard');
  revalidatePath('/profile');
  revalidatePath('/members');
  revalidatePath('/invoices');
  if (programId) {
    revalidatePath(`/programs/${programId}`);
    revalidatePath(`/classes/${programId}`);
  }
  if (memberId) revalidatePath(`/members/${memberId}`);
}

// ---------------------------------------------------------------------------
// Facilities
// ---------------------------------------------------------------------------

function readFacilityForm(formData: FormData, currency: string) {
  return {
    name: text(formData, 'name'),
    facilityType: text(formData, 'facilityType') || 'court',
    surface: optionalText(formData, 'surface'),
    indoor: checkbox(formData, 'indoor'),
    hourlyFeeCents: amountFromForm(formData, 'hourlyFee', currency) ?? 0,
    active: checkbox(formData, 'active'),
    notes: optionalText(formData, 'notes'),
  };
}

export async function createFacilityAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let createdId: string;
  try {
    const ctx = await requireOrgContext();
    const parsed = createFacilitySchema.safeParse(
      readFacilityForm(formData, ctx.settings.currency),
    );
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const facility = await createFacility(ctx, parsed.data);
    createdId = facility.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear la instalación. Inténtalo de nuevo.');
  }
  revalidateScheduling();
  const locale = await getLocale();
  redirect({ href: `/facilities/${createdId}`, locale });
  return { status: 'success', message: 'Instalación creada correctamente.' };
}

export async function updateFacilityAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const facilityId = text(formData, 'facilityId');
    if (!facilityId)
      return { status: 'error', message: 'No se encontró la instalación solicitada.' };
    const parsed = updateFacilitySchema.safeParse(
      readFacilityForm(formData, ctx.settings.currency),
    );
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await updateFacility(ctx, facilityId, parsed.data);
    revalidateScheduling();
    return { status: 'success', message: 'Instalación guardada correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar la instalación. Inténtalo de nuevo.');
  }
}

export async function setFacilityActiveAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  await setFacilityActive(ctx, text(formData, 'facilityId'), text(formData, 'active') === 'true');
  revalidateScheduling();
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

function readProgramForm(formData: FormData, currency: string) {
  return {
    kind: text(formData, 'kind') || 'group_class',
    name: text(formData, 'name'),
    description: optionalText(formData, 'description'),
    coachUserId: optionalText(formData, 'coachUserId'),
    facilityId: optionalText(formData, 'facilityId'),
    capacity: optionalInt(formData, 'capacity'),
    priceCents: amountFromForm(formData, 'price', currency) ?? 0,
    billingCadence: text(formData, 'billingCadence') || 'one_time',
    startDate: text(formData, 'startDate'),
    endDate: optionalText(formData, 'endDate'),
    recurrenceWeekday: optionalInt(formData, 'recurrenceWeekday'),
    startTime: optionalText(formData, 'startTime'),
    endTime: optionalText(formData, 'endTime'),
    bookingHorizonDays: optionalInt(formData, 'bookingHorizonDays'),
    cancellationWindowHours: optionalInt(formData, 'cancellationWindowHours'),
    waitlistEnabled: checkbox(formData, 'waitlistEnabled'),
    waitlistOfferExpiryHours: optionalInt(formData, 'waitlistOfferExpiryHours'),
    active: checkbox(formData, 'active'),
  };
}

export async function createProgramAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  let programId: string;
  try {
    const ctx = await requireOrgContext();
    const parsed = createProgramSchema.safeParse(readProgramForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const program = await createProgram(ctx, parsed.data);
    programId = program.id;
  } catch (error) {
    return actionError(error, 'No se pudo crear el programa. Inténtalo de nuevo.');
  }
  revalidateScheduling(programId);
  const locale = await getLocale();
  redirect({ href: `/programs/${programId}`, locale });
  return { status: 'success', message: 'Programa creado correctamente.' };
}

export async function updateProgramAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const programId = text(formData, 'programId');
    if (!programId) return { status: 'error', message: 'No se encontró el programa solicitado.' };
    const parsed = updateProgramSchema.safeParse(readProgramForm(formData, ctx.settings.currency));
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await updateProgram(ctx, programId, parsed.data);
    revalidateScheduling(programId);
    return { status: 'success', message: 'Programa guardado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar el programa. Inténtalo de nuevo.');
  }
}

export async function setProgramActiveAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const programId = text(formData, 'programId');
  await setProgramActive(ctx, programId, text(formData, 'active') === 'true');
  revalidateScheduling(programId);
}

// ---------------------------------------------------------------------------
// Enrollments & waitlist
// ---------------------------------------------------------------------------

export async function enrollAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const programId = text(formData, 'programId');
  const memberId = optionalText(formData, 'memberId');
  try {
    const ctx = await requireOrgContext();
    await enrollMember(ctx, {
      programId,
      memberId: memberId ?? undefined,
      overrideReason: optionalText(formData, 'overrideReason') ?? undefined,
    });
    revalidateScheduling(programId, memberId);
    return { status: 'success', message: 'Inscripción creada correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo crear la inscripción.');
  }
}

export async function cancelEnrollmentAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const programId = optionalText(formData, 'programId');
  try {
    const ctx = await requireOrgContext();
    const parsed = cancelEnrollmentSchema.safeParse({
      reason: optionalText(formData, 'reason'),
      overrideReason: optionalText(formData, 'overrideReason'),
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const row = await cancelEnrollment(ctx, text(formData, 'enrollmentId'), parsed.data);
    revalidateScheduling(programId, row.memberId);
    return {
      status: 'success',
      message: row.lateCancellation
        ? 'Inscripción cancelada (cancelación tardía).'
        : 'Inscripción cancelada correctamente.',
    };
  } catch (error) {
    return actionError(error, 'No se pudo cancelar la inscripción.');
  }
}

export async function joinWaitlistAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const programId = text(formData, 'programId');
  const memberId = optionalText(formData, 'memberId');
  try {
    const ctx = await requireOrgContext();
    await joinWaitlist(ctx, { programId, memberId: memberId ?? undefined });
    revalidateScheduling(programId, memberId);
    return { status: 'success', message: 'Te uniste a la lista de espera.' };
  } catch (error) {
    return actionError(error, 'No se pudo unir a la lista de espera.');
  }
}

export async function acceptWaitlistOfferAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const programId = optionalText(formData, 'programId');
  try {
    const ctx = await requireOrgContext();
    const enrollment = await acceptWaitlistOffer(ctx, text(formData, 'entryId'));
    revalidateScheduling(programId ?? enrollment.programId, enrollment.memberId);
    return { status: 'success', message: 'Oferta aceptada: inscripción confirmada.' };
  } catch (error) {
    return actionError(error, 'No se pudo aceptar la oferta.');
  }
}

export async function leaveWaitlistAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const programId = optionalText(formData, 'programId');
  try {
    const ctx = await requireOrgContext();
    const entry = await leaveWaitlist(ctx, text(formData, 'entryId'));
    revalidateScheduling(programId ?? entry.programId, entry.memberId);
    return { status: 'success', message: 'Saliste de la lista de espera.' };
  } catch (error) {
    return actionError(error, 'No se pudo actualizar la lista de espera.');
  }
}

// ---------------------------------------------------------------------------
// Bookings & staff blocks
// ---------------------------------------------------------------------------

function localDateTimeToIso(date: string, time: string, timeZone: string): string | null {
  if (!isValidDateOnly(date)) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return zonedDateTimeToUtc(date, time, timeZone).toISOString();
}

export async function createBookingAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const date = text(formData, 'date');
  const startTime = text(formData, 'startTime');
  let createdDate = date;
  let programId: string | null = null;
  try {
    const ctx = await requireOrgContext();
    const startsAt = localDateTimeToIso(date, startTime, ctx.settings.timezone);
    if (!startsAt) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: { date: 'Ingresa una fecha y hora válidas.' },
      };
    }
    const duration = Number(text(formData, 'durationMinutes') || '60');
    const parsed = createBookingSchema.safeParse({
      kind: text(formData, 'kind') || 'facility_reservation',
      memberId: optionalText(formData, 'memberId'),
      programId: optionalText(formData, 'programId'),
      facilityId: optionalText(formData, 'facilityId'),
      coachUserId: optionalText(formData, 'coachUserId'),
      startsAt,
      durationMinutes: Number.isFinite(duration) ? duration : Number.NaN,
      notes: optionalText(formData, 'notes'),
      overrideReason: optionalText(formData, 'overrideReason'),
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    const booking = await createBooking(ctx, parsed.data);
    programId = booking.programId;
    createdDate = date;
    revalidateScheduling(programId, booking.memberId);
  } catch (error) {
    return actionError(error, 'No se pudo crear la reserva. Inténtalo de nuevo.');
  }
  const locale = await getLocale();
  redirect({ href: `/calendar?date=${createdDate}&created=1`, locale });
  return { status: 'success', message: 'Reserva creada correctamente.' };
}

export async function cancelBookingAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const booking = await cancelBooking(ctx, text(formData, 'bookingId'), {
      reason: optionalText(formData, 'reason'),
      overrideReason: optionalText(formData, 'overrideReason'),
    });
    revalidateScheduling(null, booking.memberId);
    return {
      status: 'success',
      message: booking.lateCancellation
        ? 'Reserva cancelada (cancelación tardía).'
        : 'Reserva cancelada correctamente.',
    };
  } catch (error) {
    return actionError(error, 'No se pudo cancelar la reserva.');
  }
}

export async function createStaffBlockAction(
  _previousState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  try {
    const ctx = await requireOrgContext();
    const date = text(formData, 'date');
    const startsAt = localDateTimeToIso(date, text(formData, 'startTime'), ctx.settings.timezone);
    const endsAt = localDateTimeToIso(date, text(formData, 'endTime'), ctx.settings.timezone);
    if (!startsAt || !endsAt) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: { date: 'Ingresa una fecha y horas válidas.' },
      };
    }
    const parsed = createStaffBlockSchema.safeParse({
      resourceType: text(formData, 'resourceType') || 'facility',
      resourceId: text(formData, 'resourceId'),
      startsAt,
      endsAt,
      reason: text(formData, 'reason'),
    });
    if (!parsed.success) {
      return {
        status: 'error',
        message: 'Revisa los campos marcados.',
        fieldErrors: zodFieldErrors(parsed.error),
      };
    }
    await createStaffBlock(ctx, parsed.data);
    revalidateScheduling();
    return { status: 'success', message: 'Bloqueo creado correctamente.' };
  } catch (error) {
    return actionError(error, 'No se pudo crear el bloqueo. Inténtalo de nuevo.');
  }
}

export async function cancelStaffBlockAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  await cancelStaffBlock(ctx, text(formData, 'blockId'));
  revalidateScheduling();
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export async function markAttendanceAction(formData: FormData): Promise<void> {
  const ctx = await requireOrgContext();
  const sessionId = text(formData, 'sessionId');
  const parsed = markAttendanceSchema.safeParse({
    memberId: text(formData, 'memberId'),
    status: text(formData, 'status'),
  });
  if (!parsed.success) return;
  await markAttendance(ctx, sessionId, parsed.data);
  revalidatePath('/calendar');
  revalidatePath('/programs');
  const programId = optionalText(formData, 'programId');
  if (programId) {
    revalidatePath(`/programs/${programId}`);
    revalidatePath(`/classes/${programId}`);
  }
}
