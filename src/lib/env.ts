import { z } from 'zod';

/**
 * Server-side environment configuration. Parsed lazily so importing modules
 * during `next build` does not require every runtime secret to be present.
 */
const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL es obligatoria')
    .refine(
      (value) => value.startsWith('postgres://') || value.startsWith('postgresql://'),
      'DATABASE_URL debe ser una URL de PostgreSQL',
    ),
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET debe tener al menos 32 caracteres'),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  /** Public application URL used for payment redirect URLs (falls back to BETTER_AUTH_URL). */
  APP_URL: z.string().url().optional(),
  /**
   * Online payment gateway selection: `wompi` uses the Wompi Web Checkout
   * (requires WOMPI_* keys); `mock` is a local simulated checkout for
   * development/E2E; unset auto-detects Wompi from its keys or stays disabled.
   */
  PAYMENT_GATEWAY: z.enum(['wompi', 'mock']).optional(),
  WOMPI_PUBLIC_KEY: z.string().min(1).optional(),
  WOMPI_INTEGRITY_SECRET: z.string().min(1).optional(),
  WOMPI_EVENTS_SECRET: z.string().min(1).optional(),
  WOMPI_API_BASE: z.string().url().default('https://production.wompi.co/v1'),
  WOMPI_CHECKOUT_URL: z.string().url().default('https://checkout.wompi.co/p/'),
  WOMPI_RECONCILE_AGE_MINUTES: z.coerce.number().int().min(1).default(5),
  DEFAULT_ORGANIZATION_SLUG: z.string().min(1).default('default-club'),
  SEED_ADMIN_NAME: z.string().min(1).default('Administrador del club'),
  SEED_ADMIN_EMAIL: z.string().email().default('admin@tennisclub.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe123!'),
  SEED_ORGANIZATION_NAME: z.string().min(1).default('Club de Tenis'),
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2000),
  // Object storage (attachments: member photos, proofs, receipts). Local disk
  // is the default for dev/tests; production uses S3-compatible storage.
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().min(1).default('.storage'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // Notification providers (Phase 6). Every channel is optional: missing
  // credentials leave the channel unconfigured and its deliveries are recorded
  // as `skipped` with a visible reason instead of failing.
  EMAIL_PROVIDER: z.enum(['resend', 'ses']).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  EMAIL_REPLY_TO: z.string().email().optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_API_BASE: z.string().url().default('https://api.resend.com'),
  AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  AWS_SESSION_TOKEN: z.string().min(1).optional(),
  AWS_REGION: z.string().min(2).default('us-east-1'),
  SES_API_BASE: z.string().url().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1).optional(),
  WHATSAPP_TEMPLATE_NAME: z.string().min(1).default('club_notification'),
  WHATSAPP_API_VERSION: z.string().min(1).default('v20.0'),
  WHATSAPP_API_BASE: z.string().url().default('https://graph.facebook.com'),
  SMS_ACCOUNT_SID: z.string().min(1).optional(),
  SMS_AUTH_TOKEN: z.string().min(1).optional(),
  SMS_FROM_NUMBER: z.string().min(1).optional(),
  SMS_API_BASE: z.string().url().default('https://api.twilio.com'),
  /** Optional JSON webhook (Slack/Discord/custom) that receives unhandled error reports. */
  ERROR_REPORTING_WEBHOOK_URL: z.string().url().optional(),
});

const serverEnvObjectSchema = serverEnvSchema.superRefine((env, ctx) => {
  if (env.PAYMENT_GATEWAY === 'wompi') {
    for (const key of [
      'WOMPI_PUBLIC_KEY',
      'WOMPI_INTEGRITY_SECRET',
      'WOMPI_EVENTS_SECRET',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} es obligatoria cuando PAYMENT_GATEWAY=wompi`,
        });
      }
    }
  }
  if (env.STORAGE_DRIVER !== 's3') return;
  const required = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
  for (const key of required) {
    if (!env[key]) {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: `${key} es obligatoria cuando STORAGE_DRIVER=s3`,
      });
    }
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;

  const parsed = serverEnvObjectSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuración de entorno inválida: ${details}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/** Test helper to re-read `process.env` after changing it. */
export function resetServerEnvCache(): void {
  cachedEnv = null;
}
