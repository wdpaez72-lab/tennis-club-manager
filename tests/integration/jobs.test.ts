import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { jobs } from '@/db/schema';
import { closeDb, getDb } from '@/lib/db';
import { getOrganizationBySlug } from '@/modules/organizations/context';
import { jobHandlers } from '@/modules/jobs/handlers';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  getJobById,
  recoverStaleJobs,
} from '@/modules/jobs/service';
import { createOrganization, resetAndSeed } from './helpers';

let organizationId: string;
let otherOrganizationId: string;

beforeAll(async () => {
  await resetAndSeed();
  organizationId = (await getOrganizationBySlug('default-club')).organization.id;
  otherOrganizationId = (await createOrganization('org-jobs', 'Jobs Org')).id;
});

beforeEach(async () => {
  await getDb().delete(jobs);
});

afterAll(async () => {
  await closeDb();
});

describe('enqueueJob', () => {
  it('enqueues a queued job with defaults', async () => {
    const before = Date.now();
    const { job, created } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      payload: { hello: 'mundo' },
    });

    expect(created).toBe(true);
    expect(job).toMatchObject({
      organizationId,
      type: 'system.ping',
      payload: { hello: 'mundo' },
      dedupeKey: null,
      status: 'queued',
      attempts: 0,
      maxAttempts: 5,
      lastError: null,
      lockedAt: null,
      lockedBy: null,
      completedAt: null,
    });
    expect(job.runAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await getJobById(getDb(), job.id)).toEqual(job);
  });

  it('deduplicates by (organizationId, dedupeKey) and returns the existing job', async () => {
    const first = await enqueueJob(getDb(), {
      organizationId,
      type: 'billing.run',
      dedupeKey: 'billing:2026-06',
      payload: { month: '2026-06' },
    });
    const second = await enqueueJob(getDb(), {
      organizationId,
      type: 'billing.run',
      dedupeKey: 'billing:2026-06',
      payload: { month: 'ignored' },
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.payload).toEqual({ month: '2026-06' });
    expect(await getDb().select().from(jobs)).toHaveLength(1);
  });

  it('scopes dedupe keys per organization', async () => {
    const a = await enqueueJob(getDb(), {
      organizationId,
      type: 'billing.run',
      dedupeKey: 'same-key',
    });
    const b = await enqueueJob(getDb(), {
      organizationId: otherOrganizationId,
      type: 'billing.run',
      dedupeKey: 'same-key',
    });

    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    expect(b.job.id).not.toBe(a.job.id);
    expect(await getDb().select().from(jobs)).toHaveLength(2);
  });

  it('allows multiple jobs without a dedupe key (NULLs are distinct)', async () => {
    const a = await enqueueJob(getDb(), { organizationId, type: 'system.ping' });
    const b = await enqueueJob(getDb(), { organizationId, type: 'system.ping' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    expect(a.job.id).not.toBe(b.job.id);
  });

  it('keeps returning the existing job while the dedupe row exists, even after completion', async () => {
    const first = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      dedupeKey: 'permanent-key',
    });
    const claimed = await claimNextJob('w1');
    await completeJob(claimed!.id);

    const second = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      dedupeKey: 'permanent-key',
    });
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.status).toBe('completed');
  });

  it('accepts explicit runAt and maxAttempts', async () => {
    const runAt = new Date(Date.now() + 60_000);
    const { job } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt,
      maxAttempts: 0,
    });
    expect(job.runAt.toISOString()).toBe(runAt.toISOString());
    expect(job.maxAttempts).toBe(1);
  });
});

describe('claimNextJob', () => {
  it('claims the earliest due job and marks it running', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const due = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(now.getTime() - 5_000),
    });
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(now.getTime() + 60_000),
    });

    const claimed = await claimNextJob('worker-1', { now });
    expect(claimed).toMatchObject({
      id: due.job.id,
      status: 'running',
      attempts: 1,
      lockedBy: 'worker-1',
    });
    expect(claimed!.lockedAt?.toISOString()).toBe(now.toISOString());
    expect(claimed!.completedAt).toBeNull();

    // Only the future job remains, so nothing else is due at `now`.
    expect(await claimNextJob('worker-2', { now })).toBeNull();
  });

  it('returns null when there is no due work or when a type filter excludes everything', async () => {
    const now = new Date();
    expect(await claimNextJob('worker-1', { now })).toBeNull();

    await enqueueJob(getDb(), { organizationId, type: 'system.ping', runAt: now });
    expect(await claimNextJob('worker-1', { now, types: ['notification.dispatch'] })).toBeNull();
    expect(await claimNextJob('worker-1', { now, types: ['system.ping'] })).not.toBeNull();
  });

  it('never hands the same job to two concurrent workers (FOR UPDATE SKIP LOCKED)', async () => {
    const now = new Date();
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(now.getTime() - 1_000),
    });

    const results = await Promise.all([
      claimNextJob('worker-a', { now }),
      claimNextJob('worker-b', { now }),
    ]);
    const claimed = results.filter((job) => job !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.attempts).toBe(1);
  });

  it('lets concurrent workers claim distinct jobs in parallel', async () => {
    const now = new Date();
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(now.getTime() - 2_000),
    });
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(now.getTime() - 1_000),
    });

    const [a, b] = await Promise.all([
      claimNextJob('worker-a', { now }),
      claimNextJob('worker-b', { now }),
    ]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.id).not.toBe(b!.id);
    expect(new Set([a!.lockedBy, b!.lockedBy]).size).toBe(2);
  });
});

describe('completeJob and failJob', () => {
  it('marks a running job completed and ignores jobs that are not running', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const { job } = await enqueueJob(getDb(), { organizationId, type: 'system.ping', runAt: now });

    expect(await completeJob(job.id, { now })).toBeNull(); // still queued

    const claimed = await claimNextJob('worker-1', { now });
    const completedAt = new Date(now.getTime() + 500);
    const completed = await completeJob(claimed!.id, { now: completedAt });
    expect(completed).toMatchObject({
      id: job.id,
      status: 'completed',
      attempts: 1,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    });
    expect(completed!.completedAt?.toISOString()).toBe(completedAt.toISOString());

    expect(await completeJob(job.id, { now: completedAt })).toBeNull();
  });

  it('requeues failed attempts with exponential backoff until attempts are exhausted', async () => {
    const t0 = new Date('2026-06-01T12:00:00.000Z');
    const { job } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: t0,
      maxAttempts: 3,
    });

    // Attempt 1 → retry after 1s
    const attempt1 = await claimNextJob('w1', { now: t0 });
    expect(attempt1!.attempts).toBe(1);
    const failAt1 = new Date(t0.getTime() + 1_000);
    const failed1 = await failJob(attempt1!, new Error('fallo 1'), {
      now: failAt1,
      baseDelayMs: 1_000,
      maxDelayMs: 10_000,
    });
    expect(failed1).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastError: 'fallo 1',
      lockedAt: null,
      lockedBy: null,
    });
    expect(failed1!.completedAt).toBeNull();
    expect(failed1!.runAt.toISOString()).toBe(new Date(failAt1.getTime() + 1_000).toISOString());
    // Not due before runAt.
    expect(await claimNextJob('w1', { now: new Date(failed1!.runAt.getTime() - 1) })).toBeNull();

    // Attempt 2 → retry after 2s
    const attempt2 = await claimNextJob('w1', { now: failed1!.runAt });
    expect(attempt2!.attempts).toBe(2);
    const failAt2 = new Date(failed1!.runAt.getTime() + 500);
    const failed2 = await failJob(attempt2!, new Error('fallo 2'), {
      now: failAt2,
      baseDelayMs: 1_000,
      maxDelayMs: 10_000,
    });
    expect(failed2).toMatchObject({ status: 'queued', attempts: 2, lastError: 'fallo 2' });
    expect(failed2!.runAt.toISOString()).toBe(new Date(failAt2.getTime() + 2_000).toISOString());

    // Attempt 3 (= maxAttempts) → terminal failure
    const attempt3 = await claimNextJob('w1', { now: failed2!.runAt });
    expect(attempt3!.attempts).toBe(3);
    const failAt3 = new Date(failed2!.runAt.getTime() + 500);
    const failed3 = await failJob(attempt3!, new Error('fallo 3'), {
      now: failAt3,
      baseDelayMs: 1_000,
      maxDelayMs: 10_000,
    });
    expect(failed3).toMatchObject({
      id: job.id,
      status: 'failed',
      attempts: 3,
      lastError: 'fallo 3',
      lockedAt: null,
      lockedBy: null,
    });
    expect(failed3!.completedAt).toBeNull();

    // Terminal jobs are never claimed or transitioned again.
    expect(await claimNextJob('w1', { now: new Date(failAt3.getTime() + 60_000) })).toBeNull();
    expect(await failJob(attempt3!, new Error('tarde'))).toBeNull();
  });

  it('truncates very long error messages', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: now,
      maxAttempts: 10,
    });
    const claimed = await claimNextJob('w1', { now });
    const failed = await failJob(claimed!, new Error('x'.repeat(5_000)), {
      now,
      baseDelayMs: 1_000,
      maxDelayMs: 5_000,
    });
    expect(failed!.status).toBe('queued');
    expect(failed!.lastError).toHaveLength(2_000);
    expect(failed!.runAt.toISOString()).toBe(new Date(now.getTime() + 1_000).toISOString());
  });

  it('caps the retry delay at maxDelayMs for high attempt counts', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: now,
      maxAttempts: 20,
    });
    const claimed = await claimNextJob('w1', { now });
    const failed = await failJob({ ...claimed!, attempts: 10 }, new Error('tarde'), {
      now,
      baseDelayMs: 1_000,
      maxDelayMs: 5_000,
    });
    expect(failed!.status).toBe('queued');
    expect(failed!.runAt.toISOString()).toBe(new Date(now.getTime() + 5_000).toISOString());
  });

  it('serializes non-Error throwables into lastError', async () => {
    const now = new Date();
    await enqueueJob(getDb(), { organizationId, type: 'system.ping', runAt: now });
    const claimed = await claimNextJob('w1', { now });
    const failed = await failJob(claimed!, 'error de texto', { now });
    expect(failed!.lastError).toBe('error de texto');
  });
});

describe('recoverStaleJobs', () => {
  it('requeues jobs stuck in running past the stale threshold', async () => {
    const t0 = new Date('2026-06-01T12:00:00.000Z');
    const { job } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: t0,
      maxAttempts: 3,
    });
    await claimNextJob('crashed-worker', { now: t0 });

    // Not stale yet.
    expect(
      await recoverStaleJobs({ now: new Date(t0.getTime() + 4_000), staleAfterMs: 5_000 }),
    ).toBe(0);
    expect((await getJobById(getDb(), job.id))!.status).toBe('running');

    // Stale after 5s.
    const recoverAt = new Date(t0.getTime() + 6_000);
    expect(await recoverStaleJobs({ now: recoverAt, staleAfterMs: 5_000 })).toBe(1);
    const recovered = await getJobById(getDb(), job.id);
    expect(recovered).toMatchObject({
      status: 'queued',
      attempts: 1,
      lockedAt: null,
      lockedBy: null,
      lastError: 'Recuperado tras un bloqueo del trabajador.',
    });
    expect(recovered!.runAt.toISOString()).toBe(recoverAt.toISOString());

    // It becomes claimable again and counts the new attempt.
    const reclaimed = await claimNextJob('worker-2', { now: recoverAt });
    expect(reclaimed).toMatchObject({ id: job.id, attempts: 2, lockedBy: 'worker-2' });

    // Recovery is idempotent while the job is running and fresh.
    expect(await recoverStaleJobs({ now: recoverAt, staleAfterMs: 5_000 })).toBe(0);
  });

  it('marks stale running jobs failed when attempts are exhausted', async () => {
    const t0 = new Date('2026-06-01T12:00:00.000Z');
    const { job } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: t0,
      maxAttempts: 1,
    });
    await claimNextJob('crashed-worker', { now: t0 });

    const recoverAt = new Date(t0.getTime() + 10_000);
    expect(await recoverStaleJobs({ now: recoverAt, staleAfterMs: 5_000 })).toBe(1);
    const recovered = await getJobById(getDb(), job.id);
    expect(recovered).toMatchObject({
      status: 'failed',
      attempts: 1,
      lockedAt: null,
      lockedBy: null,
      lastError: 'El trabajador se detuvo antes de completar el trabajo; se agotaron los intentos.',
    });
    expect(await claimNextJob('worker-2', { now: recoverAt })).toBeNull();
  });

  it('recovers running jobs without a lock timestamp and ignores queued/completed jobs', async () => {
    const t0 = new Date('2026-06-01T12:00:00.000Z');
    const { job: runningNoLock } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: new Date(t0.getTime() - 1_000),
    });
    const { job: queued } = await enqueueJob(getDb(), {
      organizationId,
      type: 'system.ping',
      runAt: t0,
    });
    const claimed = await claimNextJob('w1', { now: t0 }); // earliest due = runningNoLock
    expect(claimed!.id).toBe(runningNoLock.id);
    await getDb().update(jobs).set({ lockedAt: null }).where(eq(jobs.id, runningNoLock.id));

    expect(await recoverStaleJobs({ now: new Date(t0.getTime() + 1_000), staleAfterMs: 500 })).toBe(
      1,
    );
    expect((await getJobById(getDb(), runningNoLock.id))!.status).toBe('queued');
    expect((await getJobById(getDb(), queued.id))!.status).toBe('queued');
  });
});

describe('job handler registry', () => {
  it('processes the built-in system.ping handler end to end', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      expect(jobHandlers['system.ping']).toBeTypeOf('function');

      const { job } = await enqueueJob(getDb(), { organizationId, type: 'system.ping' });
      const claimed = await claimNextJob('worker-test');
      expect(claimed!.id).toBe(job.id);

      await jobHandlers[claimed!.type]!(claimed!, { workerId: 'worker-test' });
      const completed = await completeJob(claimed!.id);
      expect(completed!.status).toBe('completed');
      expect(info).toHaveBeenCalledOnce();
      expect(JSON.parse(info.mock.calls[0]![0] as string)).toMatchObject({
        msg: 'job.ping',
        jobId: job.id,
        organizationId,
      });
    } finally {
      info.mockRestore();
    }
  });
});
