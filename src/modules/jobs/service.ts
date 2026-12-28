import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { jobs } from '@/db/schema';
import { getDb, type DbExecutor } from '@/lib/db';
import { computeRetryDelayMs } from './retry';

export type Job = typeof jobs.$inferSelect;
export type JobStatus = Job['status'];

export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_STALE_AFTER_MS = 5 * 60 * 1000;

export interface EnqueueJobInput {
  organizationId: string;
  type: string;
  payload?: Record<string, unknown>;
  /**
   * Idempotency key unique per organization. Enqueueing again with the same
   * key while the previous job exists returns the existing job (`created: false`).
   */
  dedupeKey?: string | null;
  runAt?: Date;
  maxAttempts?: number;
}

export interface EnqueueJobResult {
  job: Job;
  created: boolean;
}

/**
 * Enqueue a background job. Pass a transaction as `executor` to make the job
 * part of the same atomic unit as the domain change (outbox pattern).
 */
export async function enqueueJob(
  executor: DbExecutor,
  input: EnqueueJobInput,
): Promise<EnqueueJobResult> {
  const now = new Date();
  const dedupeKey = input.dedupeKey ?? null;
  const values = {
    organizationId: input.organizationId,
    type: input.type,
    payload: input.payload ?? {},
    dedupeKey,
    runAt: input.runAt ?? now,
    maxAttempts: Math.max(1, input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
    createdAt: now,
    updatedAt: now,
  };

  const inserted = await executor
    .insert(jobs)
    .values(values)
    .onConflictDoNothing({ target: [jobs.organizationId, jobs.dedupeKey] })
    .returning();

  const createdJob = inserted[0];
  if (createdJob) {
    return { job: createdJob, created: true };
  }

  if (!dedupeKey) {
    throw new Error('No se pudo encolar el trabajo.');
  }

  const [existing] = await executor
    .select()
    .from(jobs)
    .where(and(eq(jobs.organizationId, input.organizationId), eq(jobs.dedupeKey, dedupeKey)))
    .limit(1);

  if (!existing) {
    throw new Error('No se pudo recuperar el trabajo existente para la clave de deduplicación.');
  }

  return { job: existing, created: false };
}

export interface ClaimNextJobOptions {
  now?: Date;
  /** Restrict claiming to these job types (e.g. a dedicated worker). */
  types?: string[];
}

/**
 * Atomically claim the next due job for `workerId`.
 * Uses `FOR UPDATE SKIP LOCKED` so concurrent workers never process the same
 * row and do not block on each other. Increments `attempts` on claim.
 */
export async function claimNextJob(
  workerId: string,
  options: ClaimNextJobOptions = {},
): Promise<Job | null> {
  const now = options.now ?? new Date();

  return getDb().transaction(async (tx) => {
    const candidates = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, 'queued'),
          lte(jobs.runAt, now),
          options.types?.length ? inArray(jobs.type, options.types) : undefined,
        ),
      )
      .orderBy(asc(jobs.runAt), asc(jobs.createdAt))
      .limit(1)
      .for('update', { skipLocked: true });

    const candidate = candidates[0];
    if (!candidate) return null;

    const [claimed] = await tx
      .update(jobs)
      .set({
        status: 'running',
        lockedAt: now,
        lockedBy: workerId,
        attempts: sql`${jobs.attempts} + 1`,
        updatedAt: now,
      })
      .where(and(eq(jobs.id, candidate.id), eq(jobs.status, 'queued')))
      .returning();

    return claimed ?? null;
  });
}

export async function completeJob(
  jobId: string,
  options: { now?: Date; executor?: DbExecutor } = {},
): Promise<Job | null> {
  const now = options.now ?? new Date();
  const executor = options.executor ?? getDb();
  const [completed] = await executor
    .update(jobs)
    .set({
      status: 'completed',
      completedAt: now,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      updatedAt: now,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'running')))
    .returning();
  return completed ?? null;
}

export interface FailJobOptions {
  now?: Date;
  baseDelayMs?: number;
  maxDelayMs?: number;
  executor?: DbExecutor;
}

/**
 * Record a failed attempt. Retries with exponential backoff while
 * `attempts < maxAttempts`; otherwise the job becomes terminal (`failed`).
 */
export async function failJob(
  job: Pick<Job, 'id' | 'attempts' | 'maxAttempts'>,
  error: unknown,
  options: FailJobOptions = {},
): Promise<Job | null> {
  const now = options.now ?? new Date();
  const executor = options.executor ?? getDb();
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  const willRetry = job.attempts < job.maxAttempts;
  const delayMs = computeRetryDelayMs(job.attempts, {
    baseDelayMs: options.baseDelayMs,
    maxDelayMs: options.maxDelayMs,
  });

  const [failed] = await executor
    .update(jobs)
    .set(
      willRetry
        ? {
            status: 'queued',
            runAt: new Date(now.getTime() + delayMs),
            lastError: message,
            lockedAt: null,
            lockedBy: null,
            updatedAt: now,
          }
        : {
            status: 'failed',
            lastError: message,
            lockedAt: null,
            lockedBy: null,
            updatedAt: now,
          },
    )
    .where(and(eq(jobs.id, job.id), eq(jobs.status, 'running')))
    .returning();

  return failed ?? null;
}

/**
 * Recover jobs stuck in `running` (e.g. worker crash) after `staleAfterMs`.
 * Requeues them immediately unless attempts are exhausted, in which case they
 * are marked `failed`.
 */
export async function recoverStaleJobs(
  options: { now?: Date; staleAfterMs?: number; executor?: DbExecutor } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const threshold = new Date(now.getTime() - staleAfterMs);
  const executor = options.executor ?? getDb();

  const stale = await executor
    .select()
    .from(jobs)
    .where(
      and(eq(jobs.status, 'running'), or(lt(jobs.lockedAt, threshold), isNull(jobs.lockedAt))),
    );

  let recovered = 0;
  for (const job of stale) {
    const exhausted = job.attempts >= job.maxAttempts;
    const [updated] = await executor
      .update(jobs)
      .set(
        exhausted
          ? {
              status: 'failed',
              lastError:
                'El trabajador se detuvo antes de completar el trabajo; se agotaron los intentos.',
              lockedAt: null,
              lockedBy: null,
              updatedAt: now,
            }
          : {
              status: 'queued',
              runAt: now,
              lastError: 'Recuperado tras un bloqueo del trabajador.',
              lockedAt: null,
              lockedBy: null,
              updatedAt: now,
            },
      )
      .where(and(eq(jobs.id, job.id), eq(jobs.status, 'running')))
      .returning({ id: jobs.id });
    if (updated) recovered += 1;
  }
  return recovered;
}

export async function getJobById(executor: DbExecutor, jobId: string): Promise<Job | null> {
  const [job] = await executor.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return job ?? null;
}
