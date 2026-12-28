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
  DEFAULT_ORGANIZATION_SLUG: z.string().min(1).default('default-club'),
  SEED_ADMIN_NAME: z.string().min(1).default('Administrador del club'),
  SEED_ADMIN_EMAIL: z.string().email().default('admin@tennisclub.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe123!'),
  SEED_ORGANIZATION_NAME: z.string().min(1).default('Club de Tenis'),
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2000),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;

  const parsed = serverEnvSchema.safeParse(process.env);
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
