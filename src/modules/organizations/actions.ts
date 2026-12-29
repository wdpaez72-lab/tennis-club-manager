'use server';

import { revalidatePath } from 'next/cache';
import { getErrorMessage } from '@/lib/errors';
import type { SettingsActionState } from './action-state';
import { requireOrgContext } from './context';
import { updateOrganizationSettings, updateOrganizationSettingsSchema } from './settings';

const EDITABLE_FIELDS = [
  'name',
  'contactEmail',
  'contactPhone',
  'bookingHorizonDays',
  'cancellationWindowHours',
  'waitlistOfferExpiryHours',
  'gracePeriodDays',
  'reminderLeadHours',
] as const;

/**
 * Update club settings from the settings form. Authorization, tenant scoping
 * and audit logging happen in the service (`updateOrganizationSettings`).
 */
export async function updateSettingsAction(
  _previousState: SettingsActionState,
  formData: FormData,
): Promise<SettingsActionState> {
  try {
    const ctx = await requireOrgContext();

    const raw: Record<string, string> = {};
    for (const field of EDITABLE_FIELDS) {
      const value = formData.get(field);
      raw[field] = typeof value === 'string' ? value.trim() : '';
    }

    const parsed = updateOrganizationSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.map(String).join('.') || 'form';
        fieldErrors[key] ??= issue.message;
      }
      return { status: 'error', message: 'Revisa los campos marcados.', fieldErrors };
    }

    await updateOrganizationSettings(ctx, parsed.data);
    revalidatePath('/', 'layout');
    return { status: 'success', message: 'Configuración guardada correctamente.' };
  } catch (error) {
    return {
      status: 'error',
      message: getErrorMessage(error, 'No se pudo guardar la configuración. Inténtalo de nuevo.'),
    };
  }
}
