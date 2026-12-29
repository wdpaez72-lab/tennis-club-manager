/**
 * Production preflight: validates the environment and prints a checklist of
 * required vs recommended settings before a deploy. Exits non-zero on hard
 * failures (invalid env, weak/default secrets, non-HTTPS URLs in production,
 * sandbox/production Wompi mixing). Warnings identify optional integrations
 * that would fall back to manual/skipped behaviour.
 *
 * Usage: npm run ops:preflight
 */
import 'dotenv/config';
import { getServerEnv } from '../src/lib/env';

type Status = 'ok' | 'warn' | 'fail';
interface Check {
  name: string;
  status: Status;
  detail: string;
}

const checks: Check[] = [];
function add(name: string, status: Status, detail: string): void {
  checks.push({ name, status, detail });
}

function looksLikeDefaultSecret(secret: string): boolean {
  const normalized = secret.toLowerCase();
  return (
    secret.length < 32 ||
    normalized.includes('change') ||
    normalized.includes('test-secret') ||
    normalized.includes('ci-only') ||
    normalized.includes('replace-with')
  );
}

let env;
try {
  env = getServerEnv();
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
}

const isProd = env.NODE_ENV === 'production';
add(
  'NODE_ENV',
  isProd ? 'ok' : 'warn',
  isProd ? 'production' : `"${env.NODE_ENV}" (se espera production en despliegues)`,
);

add(
  'BETTER_AUTH_SECRET',
  looksLikeDefaultSecret(env.BETTER_AUTH_SECRET) ? 'fail' : 'ok',
  looksLikeDefaultSecret(env.BETTER_AUTH_SECRET)
    ? 'Secreto débil o de ejemplo: usa 48+ bytes aleatorios (openssl rand -base64 48).'
    : 'Secreto fuerte configurado.',
);

const appUrl = env.APP_URL ?? env.BETTER_AUTH_URL;
const httpsOk = appUrl.startsWith('https://');
add(
  'APP_URL / BETTER_AUTH_URL',
  httpsOk ? 'ok' : isProd ? 'fail' : 'warn',
  httpsOk
    ? appUrl
    : `${appUrl} (usa HTTPS en producción; los enlaces de correo y webhooks lo usan).`,
);

try {
  const dbUrl = new URL(env.DATABASE_URL);
  const localDb = ['localhost', '127.0.0.1', '::1'].includes(dbUrl.hostname);
  add(
    'DATABASE_URL',
    localDb && isProd ? 'warn' : 'ok',
    `${dbUrl.hostname}:${dbUrl.port || '5432'}${dbUrl.pathname} · SSL ${env.DATABASE_SSL ? 'activo' : 'inactivo'}`,
  );
  if (isProd && !localDb && !env.DATABASE_SSL) {
    add(
      'DATABASE_SSL',
      'warn',
      'Base gestionada remota con DATABASE_SSL=false; la mayoría exige SSL.',
    );
  }
} catch {
  add('DATABASE_URL', 'fail', 'URL de base de datos inválida.');
}

if (env.STORAGE_DRIVER === 's3') {
  add('STORAGE_DRIVER', 'ok', `s3 (${env.S3_BUCKET ?? 'sin bucket'} en ${env.S3_REGION})`);
} else {
  add(
    'STORAGE_DRIVER',
    isProd ? 'warn' : 'ok',
    'local: en producción usa S3-compatible (los adjuntos en disco no sobreviven a redeploys/backups).',
  );
}

const wompiBase = env.WOMPI_API_BASE;
const wompiSandbox = wompiBase.includes('sandbox');
const wompiConfigured = Boolean(
  env.WOMPI_PUBLIC_KEY && env.WOMPI_INTEGRITY_SECRET && env.WOMPI_EVENTS_SECRET,
);
if (env.PAYMENT_GATEWAY === 'mock') {
  add(
    'Pagos en línea',
    isProd ? 'fail' : 'warn',
    'PAYMENT_GATEWAY=mock solo debe usarse en desarrollo/pruebas.',
  );
} else if (!wompiConfigured) {
  add(
    'Pagos en línea',
    'warn',
    'Wompi sin credenciales: checkout en línea deshabilitado (pagos manuales siguen disponibles).',
  );
} else {
  const keyTest = env.WOMPI_PUBLIC_KEY?.startsWith('pub_test_');
  if (keyTest && !wompiSandbox) {
    add(
      'Pagos en línea',
      'fail',
      'WOMPI_PUBLIC_KEY es de pruebas pero WOMPI_API_BASE apunta a producción.',
    );
  } else if (!keyTest && wompiSandbox) {
    add(
      'Pagos en línea',
      'warn',
      'WOMPI_API_BASE es sandbox; configura producción antes de cobrar.',
    );
  } else {
    add(
      'Pagos en línea',
      'ok',
      `Wompi (${wompiSandbox ? 'sandbox' : 'producción'}) · base ${wompiBase}`,
    );
  }
}

const emailProvider =
  env.EMAIL_PROVIDER ?? (env.RESEND_API_KEY ? 'resend' : env.AWS_ACCESS_KEY_ID ? 'ses' : null);
if (!emailProvider || !env.EMAIL_FROM) {
  add(
    'Correo',
    'warn',
    'Sin proveedor de correo: las entregas de email quedarán "omitidas" (visibles en el registro).',
  );
} else {
  const hasKey =
    emailProvider === 'resend'
      ? Boolean(env.RESEND_API_KEY)
      : Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
  add(
    'Correo',
    hasKey ? 'ok' : 'warn',
    hasKey
      ? `Proveedor ${emailProvider} con EMAIL_FROM configurado.`
      : `EMAIL_PROVIDER=${emailProvider} sin credenciales completas.`,
  );
}

add(
  'WhatsApp',
  env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID ? 'ok' : 'warn',
  env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID
    ? `Proveedor WhatsApp configurado (plantilla ${env.WHATSAPP_TEMPLATE_NAME}).`
    : 'Sin credenciales de WhatsApp: solo se envían si el miembro da su consentimiento y el canal está activo.',
);
add(
  'SMS',
  env.SMS_ACCOUNT_SID && env.SMS_AUTH_TOKEN && env.SMS_FROM_NUMBER ? 'ok' : 'warn',
  env.SMS_ACCOUNT_SID && env.SMS_AUTH_TOKEN && env.SMS_FROM_NUMBER
    ? 'Proveedor SMS configurado.'
    : 'Sin credenciales SMS.',
);
add(
  'ERROR_REPORTING_WEBHOOK_URL',
  env.ERROR_REPORTING_WEBHOOK_URL ? 'ok' : 'warn',
  env.ERROR_REPORTING_WEBHOOK_URL
    ? 'Hook de errores configurado.'
    : 'Opcional: sin hook, los errores solo quedan en logs estructurados.',
);
add(
  'Límites de autenticación',
  isProd && process.env.E2E_RELAX_RATE_LIMITS === 'true' ? 'fail' : 'ok',
  isProd && process.env.E2E_RELAX_RATE_LIMITS === 'true'
    ? 'E2E_RELAX_RATE_LIMITS=true relaja los límites de login: elimínalo en producción.'
    : 'Límites de autenticación activos (el flag de pruebas E2E no está activo).',
);
add(
  'Dominio de pruebas del administrador',
  env.SEED_ADMIN_EMAIL.endsWith('@tennisclub.local') && isProd ? 'fail' : 'ok',
  isProd && env.SEED_ADMIN_EMAIL.endsWith('@tennisclub.local')
    ? 'Cambia SEED_ADMIN_EMAIL antes del primer seed de producción.'
    : env.SEED_ADMIN_EMAIL,
);

const failCount = checks.filter((check) => check.status === 'fail').length;
const warnCount = checks.filter((check) => check.status === 'warn').length;
for (const check of checks) {
  const icon = check.status === 'ok' ? 'OK  ' : check.status === 'warn' ? 'WARN' : 'FAIL';
  console.log(`[${icon}] ${check.name}: ${check.detail}`);
}
console.log(JSON.stringify({ ok: failCount === 0, failures: failCount, warnings: warnCount }));
if (failCount > 0) process.exitCode = 1;
