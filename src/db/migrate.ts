import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

/**
 * Apply all pending Drizzle migrations to `databaseUrl`.
 * Shared by `scripts/migrate.ts` and integration-test global setup.
 */
export async function migrateDatabase(
  databaseUrl: string,
  migrationsFolder = path.resolve(process.cwd(), 'src/db/migrations'),
): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}
