import 'dotenv/config';
import os from 'node:os';
import { getServerEnv } from '../src/lib/env';
import { closeDb } from '../src/lib/db';
import { jobHandlers } from '../src/modules/jobs/handlers';
import { enqueueDueScheduledJobs } from '../src/modules/jobs/scheduler';
import {
  claimNextJob,
  completeJob,
  DEFAULT_STALE_AFTER_MS,
  failJob,
  recoverStaleJobs,
  type Job,
} from '../src/modules/jobs/service';

/**
 * Background worker: polls the `jobs` table, claims due jobs atomically
 * (`FOR UPDATE SKIP LOCKED`) and dispatches them to the handler registry.
 * Run with `npm run worker:dev` (watch) or `npm run worker:start`.
 */

const env = getServerEnv();
const workerId = `${os.hostname()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const RECOVERY_INTERVAL_MS = 60_000;
const SCHEDULER_INTERVAL_MS = 60_000;

let shuttingDown = false;
let wakeFromSleep: (() => void) | undefined;

function log(level: 'info' | 'error', msg: string, meta: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, workerId, ...meta });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      wakeFromSleep = undefined;
      resolve();
    }, ms);
    wakeFromSleep = () => {
      clearTimeout(timer);
      wakeFromSleep = undefined;
      resolve();
    };
  });
}

function requestShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'worker.shutdown_requested', { signal });
  wakeFromSleep?.();
}

async function processJob(job: Job): Promise<void> {
  const handler = jobHandlers[job.type];
  try {
    if (!handler) {
      throw new Error(`No hay un manejador registrado para el tipo de trabajo "${job.type}".`);
    }
    await handler(job, { workerId });
    await completeJob(job.id);
    log('info', 'job.completed', { jobId: job.id, type: job.type, attempts: job.attempts });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failed = await failJob(job, error);
    log('error', 'job.failed', {
      jobId: job.id,
      type: job.type,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      willRetry: failed?.status === 'queued',
      error: message,
    });
  }
}

async function run(): Promise<void> {
  log('info', 'worker.started', {
    pollMs: env.WORKER_POLL_MS,
    handlers: Object.keys(jobHandlers),
  });

  try {
    const recovered = await recoverStaleJobs({ staleAfterMs: DEFAULT_STALE_AFTER_MS });
    if (recovered > 0) log('info', 'worker.recovered_stale_jobs', { recovered });
  } catch (error) {
    log('error', 'worker.recovery_failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  let lastRecoveryAt = Date.now();
  let lastSchedulerAt = 0;

  while (!shuttingDown) {
    try {
      if (Date.now() - lastRecoveryAt >= RECOVERY_INTERVAL_MS && !shuttingDown) {
        const recovered = await recoverStaleJobs({ staleAfterMs: DEFAULT_STALE_AFTER_MS });
        if (recovered > 0) log('info', 'worker.recovered_stale_jobs', { recovered });
        lastRecoveryAt = Date.now();
      }
      // Periodic producer: waitlist expiry, booking/session reminders and
      // invoice due-soon/overdue sweeps (deduped per organization/time bucket).
      if (Date.now() - lastSchedulerAt >= SCHEDULER_INTERVAL_MS && !shuttingDown) {
        try {
          const scheduled = await enqueueDueScheduledJobs();
          if (scheduled.created > 0) {
            log('info', 'worker.scheduled_jobs_enqueued', {
              created: scheduled.created,
              organizations: scheduled.organizations,
            });
          }
        } catch (error) {
          log('error', 'worker.scheduler_failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
        lastSchedulerAt = Date.now();
      }

      const job = await claimNextJob(workerId);
      if (!job) {
        await sleep(env.WORKER_POLL_MS);
        continue;
      }
      await processJob(job);
    } catch (error) {
      // Transient DB/network errors: back off briefly without crashing the worker.
      log('error', 'worker.loop_error', {
        error: error instanceof Error ? error.message : String(error),
      });
      await sleep(Math.min(env.WORKER_POLL_MS * 2, 30_000));
    }
  }

  log('info', 'worker.stopping', {});
  await closeDb();
  log('info', 'worker.stopped', {});
}

process.on('SIGINT', () => requestShutdown('SIGINT'));
process.on('SIGTERM', () => requestShutdown('SIGTERM'));

run().catch(async (error) => {
  log('error', 'worker.fatal', {
    error: error instanceof Error ? error.message : String(error),
  });
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
