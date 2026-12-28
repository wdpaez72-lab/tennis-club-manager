import { migrateDatabase } from '@/db/migrate';

/**
 * Vitest global setup for integration tests: applies all Drizzle migrations to
 * the test database once before any test file runs. Requires TEST_DATABASE_URL
 * (or DATABASE_URL) to be set; resolved by `vitest.integration.config.ts`.
 */
export default async function setup(): Promise<void> {
  const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('TEST_DATABASE_URL or DATABASE_URL must be set for integration tests.');
  }
  await migrateDatabase(databaseUrl);
}
