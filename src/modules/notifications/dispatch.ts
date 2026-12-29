import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { notificationDeliveries } from '@/db/schema';
import { getDb } from '@/lib/db';
import { enqueueJob } from '@/modules/jobs/service';
import {
  getEmailProvider,
  getSmsProvider,
  getWhatsAppProvider,
  PermanentDeliveryError,
} from './channels';
import { deliveryRetryDelayMs } from './retry';
import {
  renderNotificationTemplate,
  toEmailHtml,
  type RenderedNotification,
} from './templates/es-CO';
import {
  NOTIFICATION_TEMPLATE_KEYS,
  type NotificationChannel,
  type NotificationTemplateKey,
} from './types';

export const DISPATCH_BATCH_SIZE = 50;

export interface DispatchOptions {
  /** Only consider these delivery ids (retry jobs); otherwise sweep all due deliveries. */
  deliveryIds?: readonly string[];
  now?: Date;
  limit?: number;
}

export interface DispatchSummary {
  processed: number;
  sent: number;
  skipped: number;
  failed: number;
  dead: number;
  retried: number;
}

type Delivery = typeof notificationDeliveries.$inferSelect;

type SendOutcome =
  | { status: 'sent'; messageId: string | null }
  | { status: 'skipped' | 'failed' | 'dead' | 'retry'; error: string };

async function sendThroughProvider(
  delivery: Delivery,
  rendered: RenderedNotification,
): Promise<SendOutcome> {
  const channel = delivery.channel;
  if (channel === 'in_app') {
    // In-app deliveries are recorded as `sent` at creation; nothing to send.
    return { status: 'sent', messageId: `in_app:${delivery.notificationId ?? delivery.id}` };
  }
  if (channel === 'email') {
    const provider = getEmailProvider();
    const readiness = provider.checkReadiness();
    if (!readiness.configured) {
      return { status: 'skipped', error: readiness.reason ?? 'Correo no configurado.' };
    }
    const result = await provider.send({
      to: delivery.recipient,
      subject: rendered.title,
      text: rendered.body,
      html: rendered.html ?? toEmailHtml(rendered.title, rendered.body),
    });
    return { status: 'sent', messageId: result.providerMessageId };
  }
  if (channel === 'whatsapp') {
    const provider = getWhatsAppProvider();
    const readiness = provider.checkReadiness();
    if (!readiness.configured) {
      return { status: 'skipped', error: readiness.reason ?? 'WhatsApp no configurado.' };
    }
    const result = await provider.send({ to: delivery.recipient, body: rendered.body });
    return { status: 'sent', messageId: result.providerMessageId };
  }
  const provider = getSmsProvider();
  const readiness = provider.checkReadiness();
  if (!readiness.configured) {
    return { status: 'skipped', error: readiness.reason ?? 'SMS no configurado.' };
  }
  const result = await provider.send({ to: delivery.recipient, body: rendered.body });
  return { status: 'sent', messageId: result.providerMessageId };
}

function renderDelivery(delivery: Delivery): RenderedNotification {
  if (!(NOTIFICATION_TEMPLATE_KEYS as readonly string[]).includes(delivery.templateKey)) {
    throw new PermanentDeliveryError(
      `Plantilla de notificación desconocida: ${delivery.templateKey}`,
    );
  }
  return renderNotificationTemplate(
    delivery.templateKey as NotificationTemplateKey,
    delivery.channel as NotificationChannel,
    delivery.data,
    delivery.locale,
  );
}

/**
 * Process due `queued` delivery rows for an organization. Rows are claimed
 * with `FOR UPDATE SKIP LOCKED`, rendered per channel/locale and sent through
 * the channel provider:
 * - success → `sent` + provider message id + `sentAt`;
 * - missing provider/contact → `skipped` (terminal, visible reason);
 * - permanent provider error → `failed` (terminal);
 * - transient error → back to `queued` with exponential backoff + a future
 *   `notification.dispatch` retry job, or `dead` once `maxAttempts` is reached.
 * Idempotent: already-sent/terminal rows are never claimed again.
 */
export async function dispatchNotificationDeliveries(
  organizationId: string,
  options: DispatchOptions = {},
): Promise<DispatchSummary> {
  const now = options.now ?? new Date();
  const summary: DispatchSummary = {
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    dead: 0,
    retried: 0,
  };
  const deliveryIds = options.deliveryIds?.filter(Boolean) ?? [];
  if (options.deliveryIds && deliveryIds.length === 0) return summary;

  await getDb().transaction(async (tx) => {
    const conditions = [
      eq(notificationDeliveries.organizationId, organizationId),
      eq(notificationDeliveries.status, 'queued'),
      lte(notificationDeliveries.scheduledAt, now),
    ];
    if (options.deliveryIds) {
      conditions.push(inArray(notificationDeliveries.id, deliveryIds));
    }
    const due = await tx
      .select()
      .from(notificationDeliveries)
      .where(and(...conditions))
      .orderBy(asc(notificationDeliveries.scheduledAt), asc(notificationDeliveries.id))
      .limit(options.limit ?? DISPATCH_BATCH_SIZE)
      .for('update', { skipLocked: true });

    for (const delivery of due) {
      summary.processed += 1;
      const attempts = delivery.attempts + 1;
      let outcome: SendOutcome;
      try {
        const rendered = renderDelivery(delivery);
        outcome = await sendThroughProvider(delivery, rendered);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof PermanentDeliveryError) {
          outcome = { status: 'failed', error: message };
        } else if (attempts >= delivery.maxAttempts) {
          outcome = { status: 'dead', error: message };
        } else {
          outcome = { status: 'retry', error: message };
        }
      }

      const baseUpdate = { attempts, updatedAt: now };
      if (outcome.status === 'sent') {
        await tx
          .update(notificationDeliveries)
          .set({
            ...baseUpdate,
            status: 'sent',
            sentAt: now,
            providerMessageId: outcome.messageId,
            lastError: null,
          })
          .where(eq(notificationDeliveries.id, delivery.id));
        summary.sent += 1;
      } else if (outcome.status === 'skipped') {
        await tx
          .update(notificationDeliveries)
          .set({ ...baseUpdate, status: 'skipped', lastError: outcome.error })
          .where(eq(notificationDeliveries.id, delivery.id));
        summary.skipped += 1;
      } else if (outcome.status === 'failed') {
        await tx
          .update(notificationDeliveries)
          .set({ ...baseUpdate, status: 'failed', lastError: outcome.error })
          .where(eq(notificationDeliveries.id, delivery.id));
        summary.failed += 1;
      } else if (outcome.status === 'dead') {
        await tx
          .update(notificationDeliveries)
          .set({ ...baseUpdate, status: 'dead', lastError: outcome.error })
          .where(eq(notificationDeliveries.id, delivery.id));
        summary.dead += 1;
      } else {
        const nextAttemptAt = new Date(now.getTime() + deliveryRetryDelayMs(attempts));
        await tx
          .update(notificationDeliveries)
          .set({
            ...baseUpdate,
            status: 'queued',
            scheduledAt: nextAttemptAt,
            lastError: outcome.error,
          })
          .where(eq(notificationDeliveries.id, delivery.id));
        await enqueueJob(tx, {
          organizationId,
          type: 'notification.dispatch',
          payload: { deliveryIds: [delivery.id] },
          dedupeKey: `dispatch:retry:${delivery.id}:${attempts}`,
          runAt: nextAttemptAt,
        });
        summary.retried += 1;
      }
    }
  });

  return summary;
}

/** Worker handler for `notification.dispatch` jobs (targeted retry or due sweep). */
export async function processNotificationDispatchJob(
  organizationId: string,
  payload: Record<string, unknown> = {},
  now?: Date,
): Promise<DispatchSummary> {
  const rawIds = payload.deliveryIds;
  const deliveryIds = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : undefined;
  return dispatchNotificationDeliveries(organizationId, {
    deliveryIds: deliveryIds && deliveryIds.length > 0 ? deliveryIds : undefined,
    now,
  });
}
