import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { organizationSettings, organizations } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { NotFoundError } from '@/lib/errors';
import { logAudit } from '@/modules/audit/service';
import { requirePermission, type OrgContext, type OrganizationSettings } from './context';

/** Editable club settings in Phase 0 (locale/currency/timezone are display-only for now). */
export const updateOrganizationSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener al menos 2 caracteres.')
    .max(120, 'El nombre es demasiado largo.'),
  contactEmail: z.preprocess(
    (value) => {
      if (value === null || value === undefined) return '';
      return typeof value === 'string' ? value.trim() : value;
    },
    z
      .union([z.literal(''), z.email('Ingresa un correo electrónico válido.').max(254)])
      .transform((value) => (value === '' ? null : value.toLowerCase())),
  ),
  contactPhone: z.preprocess(
    (value) => (value === null || value === undefined ? '' : value),
    z
      .string()
      .trim()
      .max(40, 'El teléfono es demasiado largo.')
      .transform((value) => (value === '' ? null : value)),
  ),
  bookingHorizonDays: z.coerce
    .number({ error: 'Ingresa un número válido.' })
    .int('Debe ser un número entero.')
    .min(1, 'Mínimo 1 día.')
    .max(365, 'Máximo 365 días.'),
  cancellationWindowHours: z.coerce
    .number({ error: 'Ingresa un número válido.' })
    .int('Debe ser un número entero.')
    .min(0, 'Mínimo 0 horas.')
    .max(720, 'Máximo 720 horas.'),
  waitlistOfferExpiryHours: z.coerce
    .number({ error: 'Ingresa un número válido.' })
    .int('Debe ser un número entero.')
    .min(1, 'Mínimo 1 hora.')
    .max(168, 'Máximo 168 horas.'),
  gracePeriodDays: z.coerce
    .number({ error: 'Ingresa un número válido.' })
    .int('Debe ser un número entero.')
    .min(0, 'Mínimo 0 días.')
    .max(90, 'Máximo 90 días.'),
  reminderLeadHours: z.coerce
    .number({ error: 'Ingresa un número válido.' })
    .int('Debe ser un número entero.')
    .min(1, 'Mínimo 1 hora.')
    .max(168, 'Máximo 168 horas.')
    .default(24),
});

export type UpdateOrganizationSettingsInput = z.infer<typeof updateOrganizationSettingsSchema>;

/** Tenant-scoped settings read (always filtered by `organizationId`). */
export async function getOrganizationSettings(
  organizationId: string,
  executor: DbExecutor = getDb(),
): Promise<OrganizationSettings> {
  const [settings] = await executor
    .select()
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId))
    .limit(1);

  if (!settings) {
    throw new NotFoundError('No se encontró la configuración del club.');
  }
  return settings;
}

const AUDITED_FIELDS = [
  'name',
  'contactEmail',
  'contactPhone',
  'bookingHorizonDays',
  'cancellationWindowHours',
  'waitlistOfferExpiryHours',
  'gracePeriodDays',
  'reminderLeadHours',
] as const;

function pickAudited(settings: OrganizationSettings) {
  return Object.fromEntries(AUDITED_FIELDS.map((field) => [field, settings[field]]));
}

/**
 * Update editable club settings. Requires `settings:manage`, scopes every
 * statement to `ctx.organizationId`, and writes an audit entry in the same
 * transaction.
 */
export async function updateOrganizationSettings(
  ctx: Pick<OrgContext, 'organizationId' | 'user' | 'roles' | 'permissions'>,
  input: UpdateOrganizationSettingsInput,
): Promise<OrganizationSettings> {
  requirePermission(ctx, 'settings:manage');
  const parsed = updateOrganizationSettingsSchema.parse(input);

  return getDb().transaction(async (tx) => {
    const before = await getOrganizationSettings(ctx.organizationId, tx);
    const now = new Date();

    const [updated] = await tx
      .update(organizationSettings)
      .set({ ...parsed, updatedAt: now })
      .where(eq(organizationSettings.organizationId, ctx.organizationId))
      .returning();

    if (!updated) {
      throw new NotFoundError('No se encontró la configuración del club.');
    }

    // Keep the tenant display name consistent with its settings.
    await tx
      .update(organizations)
      .set({ name: parsed.name, updatedAt: now })
      .where(eq(organizations.id, ctx.organizationId));

    await logAudit(
      ctx,
      'settings.update',
      { type: 'organization_settings', id: ctx.organizationId },
      { before: pickAudited(before), after: pickAudited(updated) },
      tx,
    );

    return updated;
  });
}
