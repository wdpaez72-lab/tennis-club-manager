import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/db/schema';
import { getServerEnv } from '@/lib/env';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Either the root database client or an open transaction. */
export type DbExecutor = Database | Transaction;

type GlobalWithDb = typeof globalThis & {
  __tennisPool?: Pool;
  __tennisDb?: Database;
};

const globalForDb = globalThis as GlobalWithDb;

/**
 * Lazily created connection pool. Cached on `globalThis` so Next.js dev HMR
 * and worker reloads do not leak pools.
 */
export function getPool(): Pool {
  if (!globalForDb.__tennisPool) {
    const env = getServerEnv();
    globalForDb.__tennisPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: env.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
      // Lets test/script processes exit once the pool is idle instead of hanging.
      allowExitOnIdle: env.NODE_ENV !== 'production',
    });
    globalForDb.__tennisPool.on('error', (error) => {
      console.error('[db] Unexpected idle client error', error);
    });
  }
  return globalForDb.__tennisPool;
}

export function getDb(): Database {
  if (!globalForDb.__tennisDb) {
    globalForDb.__tennisDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__tennisDb;
}

/** Extract the PostgreSQL SQLSTATE from a driver error (including Drizzle wrappers). */
export function getPgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** True for unique-constraint violations (`23505`), regardless of driver wrapping. */
export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

/** True for PostgreSQL exclusion-constraint violations (`23P01`, e.g. overlapping resource blocks). */
export function isExclusionViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23P01';
}

/** True for foreign-key violations (`23503`). */
export function isForeignKeyViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23503';
}

/** Run a callback inside a database transaction. */
export async function withTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return getDb().transaction(fn);
}

/** Close the pool (scripts, worker shutdown, tests). Safe to call repeatedly. */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.__tennisPool;
  globalForDb.__tennisPool = undefined;
  globalForDb.__tennisDb = undefined;
  if (pool) {
    await pool.end();
  }
}
