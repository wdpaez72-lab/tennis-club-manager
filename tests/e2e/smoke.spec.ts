import { expect, test, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';

function isMobileProject(testInfo: TestInfo): boolean {
  const viewport = testInfo.project.use.viewport;
  return Boolean(viewport && viewport.width < 1024);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

async function expectSpanishDocument(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-CO');
}

test.describe('Phase 0 smoke', () => {
  test('anonymous visitors are redirected to the Spanish login page', async ({
    page,
    request,
  }, testInfo) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login$/);
    await expectSpanishDocument(page);

    await expect(page.getByText('Inicia sesión', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Correo electrónico')).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible();
    if (!isMobileProject(testInfo)) {
      // The brand story panel is desktop-only; mobile shows the compact logo header.
      await expect(page.getByText('Tu club de tenis, organizado en un solo lugar.')).toBeVisible();
    }

    // PWA basics: manifest, icons and the app metadata are wired up.
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    const manifestResponse = await request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as {
      name: string;
      display: string;
      icons: Array<{ src: string; sizes: string }>;
    };
    expect(manifest.name).toContain('Club de Tenis');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
    for (const icon of manifest.icons) {
      const iconResponse = await request.get(icon.src);
      expect(iconResponse.status(), `${icon.src} should be served`).toBe(200);
      expect(iconResponse.headers()['content-type']).toContain('image/png');
    }

    await expectNoHorizontalOverflow(page);

    // Phone-width layout sanity (375px project only): the form fits and fields are reachable.
    const phoneViewport = testInfo.project.use.viewport;
    if (phoneViewport && phoneViewport.width <= 375) {
      const emailBox = await page.getByLabel('Correo electrónico').boundingBox();
      expect(emailBox).not.toBeNull();
      expect(emailBox!.x).toBeGreaterThanOrEqual(0);
      expect(emailBox!.x + emailBox!.width).toBeLessThanOrEqual(375);
    }
  });

  test('admin signs in, navigates the Spanish shell and signs out', async ({ page }, testInfo) => {
    const mobile = isMobileProject(testInfo);

    await page.goto('/login');

    // Wrong credentials produce a generic Spanish error and keep the user on /login.
    await page.getByLabel('Correo electrónico').fill(ADMIN_EMAIL);
    await page.getByLabel('Contraseña', { exact: true }).fill('DefinitelyWrong123!');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page.getByText('Correo electrónico o contraseña incorrectos.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);

    // Correct credentials reach the dashboard inside the authenticated shell.
    await page.getByLabel('Correo electrónico').fill(ADMIN_EMAIL);
    await page.getByLabel('Contraseña', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expectSpanishDocument(page);

    await expect(
      page.getByText(/^(Buenos días|Buenas tardes|Buenas noches), .+/).first(),
    ).toBeVisible();
    await expect(page.getByText(/^Hoy es /).first()).toBeVisible();
    await expect(page.getByText('Tu club', { exact: true })).toBeVisible();
    await expect(page.getByText('Tus roles', { exact: true })).toBeVisible();
    await expect(page.getByText('Acciones rápidas', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Resumen financiero', exact: true }),
    ).toBeVisible();

    const visibleNav = page.locator('nav[aria-label="Navegación principal"]:visible');
    await expect(visibleNav.getByRole('link', { name: 'Panel' })).toBeVisible();
    await expect(visibleNav.getByRole('link', { name: 'Ajustes' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    if (mobile) {
      // Desktop sidebar is hidden; the mobile top bar + bottom navigation take over.
      await expect(page.locator('aside')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Abrir menú de navegación' })).toBeVisible();

      // Drawer navigation.
      await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByRole('link', { name: 'Panel' })).toBeVisible();
      await expect(drawer.getByRole('link', { name: 'Ajustes' })).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
      await drawer.getByRole('button', { name: 'Cerrar', exact: true }).click();
      await expect(drawer).toBeHidden();

      // Account sheet from the bottom navigation.
      await page
        .locator('nav[aria-label="Navegación principal"]:visible')
        .getByRole('button', { name: 'Cuenta' })
        .click();
      const accountSheet = page.getByRole('dialog');
      await expect(accountSheet).toBeVisible();
      await expect(accountSheet.getByText(ADMIN_EMAIL)).toBeVisible();
      await expect(accountSheet.getByText('Administrador')).toBeVisible();
      await accountSheet.getByRole('button', { name: 'Cerrar', exact: true }).click();
      await expect(accountSheet).toBeHidden();
    } else {
      // Desktop: fixed sidebar navigation and top bar with role badges.
      await expect(page.locator('aside')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Abrir menú de navegación' })).toBeHidden();
    }

    // Navigate to settings (through the drawer on mobile, sidebar on desktop).
    if (mobile) {
      await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
      const drawer = page.getByRole('dialog');
      await drawer.getByRole('link', { name: 'Ajustes' }).click();
    } else {
      await visibleNav.getByRole('link', { name: 'Ajustes' }).click();
    }
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByText('Ajustes del club', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Editar configuración', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Nombre del club')).not.toHaveValue('');
    await expect(page.getByText('Zona horaria', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('America/Bogota').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Sign out returns to the login page and invalidates the session.
    if (mobile) {
      await page
        .locator('nav[aria-label="Navegación principal"]:visible')
        .getByRole('button', { name: 'Cuenta' })
        .click();
      const accountSheet = page.getByRole('dialog');
      await accountSheet.getByRole('button', { name: 'Cerrar sesión' }).click();
    } else {
      await page.locator('aside').getByRole('button', { name: 'Cerrar sesión' }).click();
    }
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible();

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login$/);
  });
});
