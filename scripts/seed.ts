import 'dotenv/config';
import { seedDatabase } from '../src/db/seed';
import { closeDb } from '../src/lib/db';

async function main() {
  const result = await seedDatabase();

  console.log(`Organización lista: ${result.organizationSlug} (${result.organizationId})`);
  console.log(`Roles verificados: ${result.rolesSeeded}`);
  console.log(`Deportes nuevos: ${result.sportsSeeded}`);
  console.log(`Configuración creada: ${result.settingsCreated ? 'sí' : 'no (ya existía)'}`);

  if (result.adminCreated) {
    console.log('');
    console.log('Administrador creado. Credenciales (se muestran una sola vez):');
    console.log(`  Correo:     ${result.adminEmail}`);
    console.log(
      `  Contraseña: ${process.env.SEED_ADMIN_PASSWORD ?? '(definida en SEED_ADMIN_PASSWORD)'}`,
    );
    console.log('');
    console.log('Cambia la contraseña en producción y nunca compartas este valor.');
  } else {
    console.log(`El administrador ${result.adminEmail} ya existía; no se modificó su contraseña.`);
  }
}

main()
  .catch((error) => {
    console.error('Error al sembrar la base de datos:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
