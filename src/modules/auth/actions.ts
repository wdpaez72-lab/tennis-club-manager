'use server';

import { headers } from 'next/headers';
import { getLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { getAuth } from './auth';
import { checkRateLimit, getClientIpFromHeaders, resetRateLimit } from './rate-limit';
import type { LoginActionState } from './action-state';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
// `E2E_RELAX_RATE_LIMITS=true` is only set by the Playwright web server (many
// scripted logins from loopback); `ops:preflight` rejects it in production.
const RELAX_RATE_LIMITS = process.env.E2E_RELAX_RATE_LIMITS === 'true';
const LOGIN_MAX_PER_ACCOUNT = RELAX_RATE_LIMITS ? 500 : 8;
const LOGIN_MAX_PER_IP = RELAX_RATE_LIMITS ? 2_000 : 20;

/**
 * Login server action used by the web form. Thin wrapper: validates input,
 * applies rate limiting, delegates credential verification to Better Auth
 * (which sets the httpOnly session cookie via the `nextCookies` plugin) and
 * redirects to the dashboard.
 */
export async function loginAction(
  _previousState: LoginActionState,
  formData: FormData,
): Promise<LoginActionState> {
  const rawEmail = formData.get('email');
  const rawPassword = formData.get('password');
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const password = typeof rawPassword === 'string' ? rawPassword : '';

  const fieldErrors: NonNullable<LoginActionState['fieldErrors']> = {};
  if (!email) {
    fieldErrors.email = 'Ingresa tu correo electrónico.';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fieldErrors.email = 'Ingresa un correo electrónico válido.';
  }
  if (!password) {
    fieldErrors.password = 'Ingresa tu contraseña.';
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors };
  }

  const requestHeaders = await headers();
  const ip = getClientIpFromHeaders(requestHeaders);
  const ipLimit = checkRateLimit(`login:ip:${ip}`, {
    limit: LOGIN_MAX_PER_IP,
    windowMs: LOGIN_WINDOW_MS,
  });
  const accountLimit = checkRateLimit(`login:account:${email}`, {
    limit: LOGIN_MAX_PER_ACCOUNT,
    windowMs: LOGIN_WINDOW_MS,
  });

  if (!ipLimit.allowed || !accountLimit.allowed) {
    return {
      error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
    };
  }

  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: requestHeaders });
  } catch {
    // Generic message: never reveal whether the email exists or the password was wrong.
    return { error: 'Correo electrónico o contraseña incorrectos.' };
  }

  resetRateLimit(`login:account:${email}`);
  const locale = await getLocale();
  redirect({ href: '/dashboard', locale });
  // `redirect` throws at runtime; this satisfies the return type for TypeScript.
  return {};
}

/** Sign out the current session and return to the login page. */
export async function logoutAction(): Promise<void> {
  const requestHeaders = await headers();
  try {
    await getAuth().api.signOut({ headers: requestHeaders });
  } catch {
    // Session may already be gone; still clear the cookie/redirect below.
  }
  const locale = await getLocale();
  redirect({ href: '/login', locale });
}
