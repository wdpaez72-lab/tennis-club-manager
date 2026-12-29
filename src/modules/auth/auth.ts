import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { bearer } from 'better-auth/plugins/bearer';
import { accounts, sessions, users, verifications } from '@/db/schema';
import { getDb } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { sendPasswordResetForUser } from '@/modules/notifications/password-reset';

/**
 * Better Auth configuration:
 * - Email + password with secure httpOnly session cookies (web).
 * - `bearer()` accepts `Authorization: Bearer <session token>` for the
 *   versioned `/api/v1` API, reserving token auth for future native clients.
 * - `nextCookies()` must be the last plugin so server actions can set cookies.
 */
export function createAuth() {
  const env = getServerEnv();
  // Automated E2E suites sign in many times from one loopback IP; the flag is
  // rejected in production by `ops:preflight` and must never be set there.
  const relaxRateLimits = process.env.E2E_RELAX_RATE_LIMITS === 'true';

  return betterAuth({
    appName: 'Tennis Club Manager',
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: drizzleAdapter(getDb(), {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: false,
      // Password reset emails go through the notification outbox (no provider
      // configured → delivery recorded as skipped, never throwing here).
      sendResetPassword: async ({ user, url }) => {
        try {
          await sendPasswordResetForUser({
            userId: user.id,
            name: user.name,
            email: user.email,
            locale: (user as { locale?: string | null }).locale ?? null,
            resetUrl: url,
          });
        } catch (error) {
          console.error('[auth] No se pudo encolar el correo de restablecimiento', error);
        }
      },
    },
    user: {
      additionalFields: {
        locale: {
          type: 'string',
          required: false,
          defaultValue: 'es-CO',
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh sliding expiry at most once a day
    },
    rateLimit: {
      // Better Auth's built-in limiter guards /api/auth/* in production.
      // Login server actions additionally use our own helper (rate-limit.ts)
      // so local/dev and non-production deployments are throttled too.
      enabled: env.NODE_ENV === 'production',
      window: 60,
      max: relaxRateLimits ? 5_000 : 120,
      customRules: {
        '/sign-in/email': { window: 60, max: relaxRateLimits ? 500 : 10 },
        '/sign-up/email': { window: 60, max: relaxRateLimits ? 500 : 5 },
      },
    },
    advanced: {
      cookiePrefix: 'tennis-club',
    },
    plugins: [bearer(), nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let cachedAuth: Auth | undefined;

/** Lazy singleton so importing this module does not require env at build time. */
export function getAuth(): Auth {
  if (!cachedAuth) cachedAuth = createAuth();
  return cachedAuth;
}

export function resetAuthForTests(): void {
  cachedAuth = undefined;
}
