import { headers } from 'next/headers';
import { getAuth } from './auth';

/** Resolve the Better Auth session from arbitrary request headers (route handlers, tests). */
export async function getSessionFromHeaders(requestHeaders: Headers) {
  return getAuth().api.getSession({ headers: requestHeaders });
}

export type AuthSession = NonNullable<Awaited<ReturnType<typeof getSessionFromHeaders>>>;

/** Resolve the current session in Server Components and Server Actions. */
export async function getCurrentSession(): Promise<AuthSession | null> {
  const requestHeaders = await headers();
  return getSessionFromHeaders(requestHeaders);
}
