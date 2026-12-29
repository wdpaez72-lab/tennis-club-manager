import { z } from 'zod';
import { isUuid } from '@/lib/validation';
import { ROLE_KEYS } from '@/modules/auth/permissions';
import { DELIVERY_STATUSES, NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from './types';

export const notificationPreferencesPutSchema = z.object({
  preferences: z
    .array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES, {
          error: 'Categoría de notificación no válida.',
        }),
        channel: z.enum(NOTIFICATION_CHANNELS, { error: 'Canal de notificación no válido.' }),
        enabled: z.boolean({ error: 'El valor de la preferencia debe ser booleano.' }),
      }),
    )
    .min(1, 'Envía al menos una preferencia.')
    .max(NOTIFICATION_CATEGORIES.length * NOTIFICATION_CHANNELS.length),
});
export type NotificationPreferencesPutInput = z.infer<typeof notificationPreferencesPutSchema>;

const optionalTrimmedUuidList = z
  .array(z.string().trim().refine(isUuid, 'Identificador no válido.'))
  .max(500)
  .optional();

export const announcementAudienceSchema = z
  .object({
    all: z.boolean().optional(),
    roles: z
      .array(z.enum(ROLE_KEYS, { error: 'Rol no válido.' }))
      .max(ROLE_KEYS.length)
      .optional(),
    programIds: optionalTrimmedUuidList,
    memberIds: optionalTrimmedUuidList,
  })
  .superRefine((audience, ctx) => {
    const hasSelector =
      audience.all === true ||
      (audience.roles?.length ?? 0) > 0 ||
      (audience.programIds?.length ?? 0) > 0 ||
      (audience.memberIds?.length ?? 0) > 0;
    if (!hasSelector) {
      ctx.addIssue({
        code: 'custom',
        path: ['audience'],
        message: 'Selecciona al menos un destinatario para el anuncio.',
      });
    }
  });
export type AnnouncementAudienceInput = z.infer<typeof announcementAudienceSchema>;

export const announcementAudienceInputSchema = z.object({
  audience: announcementAudienceSchema,
});

export const createAnnouncementSchema = z.object({
  title: z
    .string({ error: 'Ingresa un título para el anuncio.' })
    .trim()
    .min(3, 'El título debe tener al menos 3 caracteres.')
    .max(120, 'El título es demasiado largo.'),
  body: z
    .string({ error: 'Ingresa el contenido del anuncio.' })
    .trim()
    .min(3, 'El contenido debe tener al menos 3 caracteres.')
    .max(2000, 'El contenido es demasiado largo.'),
  audience: announcementAudienceSchema,
});
export type CreateAnnouncementInput = z.input<typeof createAnnouncementSchema>;
export type CreateAnnouncementData = z.output<typeof createAnnouncementSchema>;

export const listDeliveriesQuerySchema = z.object({
  channel: z.enum(NOTIFICATION_CHANNELS).optional(),
  status: z.enum(DELIVERY_STATUSES).optional(),
});
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
