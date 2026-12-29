import { and, count, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { announcements, users, type Announcement, type AnnouncementAudience } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { isUuid, parseInput } from '@/lib/validation';
import { logAudit } from '@/modules/audit/service';
import { requireStaffPermission, type BillingActor } from '@/modules/memberships/access';
import { resolveAnnouncementAudience } from './recipients';
import { notify, type NotifyResult } from './service';
import {
  announcementAudienceInputSchema,
  createAnnouncementSchema,
  type AnnouncementAudienceInput,
  type CreateAnnouncementInput,
} from './validation';

const NOT_FOUND = 'No se encontró el anuncio solicitado.';

export interface AnnouncementListItem extends Announcement {
  createdByName: string | null;
}

export interface AnnouncementAudiencePreview {
  recipientCount: number;
  sampleNames: string[];
}

export interface AnnouncementSendResult {
  announcement: Announcement;
  notify: NotifyResult;
}

function normalizeAudience(audience: AnnouncementAudienceInput): AnnouncementAudience {
  const normalized: AnnouncementAudience = {};
  if (audience.all) normalized.all = true;
  if (audience.roles && audience.roles.length > 0) normalized.roles = [...new Set(audience.roles)];
  if (audience.programIds && audience.programIds.length > 0) {
    normalized.programIds = [...new Set(audience.programIds)];
  }
  if (audience.memberIds && audience.memberIds.length > 0) {
    normalized.memberIds = [...new Set(audience.memberIds)];
  }
  return normalized;
}

/**
 * Preview how many users an audience selector resolves to (plus a few sample
 * names) without sending anything. Requires `announcements:send` (club-wide).
 */
export async function previewAnnouncementAudience(
  ctx: BillingActor,
  input: { audience: AnnouncementAudienceInput },
  executor: DbExecutor = getDb(),
): Promise<AnnouncementAudiencePreview> {
  requireStaffPermission(ctx, 'announcements:send');
  const parsed = parseInput(announcementAudienceInputSchema, input);
  const recipients = await resolveAnnouncementAudience(
    executor,
    ctx.organizationId,
    normalizeAudience(parsed.audience),
  );
  return {
    recipientCount: recipients.length,
    sampleNames: recipients.slice(0, 5).map((recipient) => recipient.name),
  };
}

/** Create a draft announcement (requires `announcements:send`); audited. */
export async function createAnnouncement(
  ctx: BillingActor,
  input: CreateAnnouncementInput,
): Promise<Announcement> {
  requireStaffPermission(ctx, 'announcements:send');
  const parsed = parseInput(createAnnouncementSchema, input);
  const audience = normalizeAudience(parsed.audience);
  return getDb().transaction(async (tx) => {
    const recipients = await resolveAnnouncementAudience(tx, ctx.organizationId, audience);
    const now = new Date();
    const [row] = await tx
      .insert(announcements)
      .values({
        organizationId: ctx.organizationId,
        title: parsed.title,
        body: parsed.body,
        audience,
        status: 'draft',
        recipientCount: recipients.length,
        createdByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('No se pudo crear el anuncio.');
    await logAudit(
      ctx,
      'announcement.create',
      { type: 'announcement', id: row.id },
      {
        after: {
          title: row.title,
          audience: row.audience,
          status: row.status,
          recipientCount: row.recipientCount,
        },
      },
      tx,
    );
    return row;
  });
}

export interface AnnouncementListResult {
  items: AnnouncementListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listAnnouncements(
  ctx: BillingActor,
  pagination: { page?: number; pageSize?: number } = {},
  executor: DbExecutor = getDb(),
): Promise<AnnouncementListResult> {
  requireStaffPermission(ctx, 'announcements:send');
  const page = Math.max(1, Math.trunc(pagination.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(pagination.pageSize ?? 20)));
  const creator = alias(users, 'announcement_creator');
  const where = eq(announcements.organizationId, ctx.organizationId);
  const [totalRow] = await executor.select({ value: count() }).from(announcements).where(where);
  const rows = await executor
    .select({ announcement: announcements, createdByName: creator.name })
    .from(announcements)
    .leftJoin(creator, eq(creator.id, announcements.createdByUserId))
    .where(where)
    .orderBy(desc(announcements.createdAt), desc(announcements.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: rows.map((row) => ({ ...row.announcement, createdByName: row.createdByName ?? null })),
    total: Number(totalRow?.value ?? 0),
    page,
    pageSize,
  };
}

export async function getAnnouncement(
  ctx: BillingActor,
  announcementId: string,
  executor: DbExecutor = getDb(),
): Promise<AnnouncementListItem> {
  requireStaffPermission(ctx, 'announcements:send');
  if (!isUuid(announcementId)) throw new NotFoundError(NOT_FOUND);
  const creator = alias(users, 'announcement_creator');
  const [row] = await executor
    .select({ announcement: announcements, createdByName: creator.name })
    .from(announcements)
    .leftJoin(creator, eq(creator.id, announcements.createdByUserId))
    .where(
      and(
        eq(announcements.id, announcementId),
        eq(announcements.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError(NOT_FOUND);
  return { ...row.announcement, createdByName: row.createdByName ?? null };
}

/**
 * Send a draft announcement: re-resolves the audience under a row lock, fans
 * out one notification per recipient through the engine (inbox rows +
 * channel deliveries + dispatch job, respecting preferences), marks the
 * announcement `sent` and audits `announcement.send` — all in one transaction.
 */
export async function sendAnnouncement(
  ctx: BillingActor,
  announcementId: string,
): Promise<AnnouncementSendResult> {
  requireStaffPermission(ctx, 'announcements:send');
  if (!isUuid(announcementId)) throw new NotFoundError(NOT_FOUND);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(announcements)
      .where(
        and(
          eq(announcements.id, announcementId),
          eq(announcements.organizationId, ctx.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) throw new NotFoundError(NOT_FOUND);
    if (existing.status !== 'draft') {
      throw new ConflictError('El anuncio ya fue enviado o está en proceso de envío.');
    }
    const recipients = await resolveAnnouncementAudience(tx, ctx.organizationId, existing.audience);
    if (recipients.length === 0) {
      throw new ValidationError(
        'El anuncio no tiene destinatarios. Ajusta la audiencia antes de enviarlo.',
        [{ path: 'audience', message: 'Sin destinatarios.' }],
      );
    }
    const now = new Date();
    await tx
      .update(announcements)
      .set({ status: 'sending', updatedAt: now })
      .where(eq(announcements.id, existing.id));

    const notifyResult = await notify(tx, ctx, {
      eventKey: 'announcement',
      recipients,
      data: {
        title: existing.title,
        body: existing.body,
        organizationName: ctx.settings.name,
        announcementId: existing.id,
      },
      dedupeKey: `announcement:${existing.id}`,
    });

    const [updated] = await tx
      .update(announcements)
      .set({
        status: 'sent',
        sentAt: now,
        recipientCount: recipients.length,
        updatedAt: now,
      })
      .where(eq(announcements.id, existing.id))
      .returning();
    if (!updated) throw new NotFoundError(NOT_FOUND);

    await logAudit(
      ctx,
      'announcement.send',
      { type: 'announcement', id: updated.id },
      {
        before: { status: existing.status },
        after: { status: updated.status, recipientCount: updated.recipientCount },
        notificationsCreated: notifyResult.notificationsCreated,
        deliveriesCreated: notifyResult.deliveriesCreated,
        queued: notifyResult.queued,
        skipped: notifyResult.skipped,
      },
      tx,
    );
    return { announcement: updated, notify: notifyResult };
  });
}
