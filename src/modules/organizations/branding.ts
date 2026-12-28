import { cache } from 'react';
import { getDefaultOrganization } from './context';

/**
 * Branding for metadata/manifest-like surfaces. Never throws: if the database
 * is unreachable the UI falls back to the translated default name.
 */
export const getOrganizationBrandSafe = cache(async () => {
  try {
    const { organization, settings } = await getDefaultOrganization();
    return {
      name: settings.name || organization.name,
      slug: organization.slug,
    };
  } catch {
    return null;
  }
});
