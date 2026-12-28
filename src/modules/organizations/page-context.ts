import { cache } from 'react';
import { getLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { UnauthorizedError } from '@/lib/errors';
import { requireOrgContext, type OrgContext } from './context';

/**
 * Page-level wrapper around `requireOrgContext` for authenticated pages.
 * Anonymous visitors are redirected to the login page instead of letting the
 * error bubble out of parallel page rendering. `ForbiddenError` (authenticated
 * user without a role) is rethrown so the `(app)` layout can render the
 * access-denied screen.
 */
export const requirePageOrgContext = cache(async (): Promise<OrgContext> => {
  try {
    return await requireOrgContext();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      const locale = await getLocale();
      redirect({ href: '/login', locale });
    }
    throw error;
  }
});
