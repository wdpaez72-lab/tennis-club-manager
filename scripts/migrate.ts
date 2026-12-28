import 'dotenv/config';
import { migrateDatabase } from '../src/db/migrate';
import { getServerEnv } from '../src/lib/env';

async function main() {
  const env = getServerEnv();
  await migrateDatabase(env.DATABASE_URL);
  console.log('Migraciones aplicadas correctamente.');
}

main().catch((error) => {
  console.error('Error al aplicar migraciones:', error);
  process.exitCode = 1;
});
