import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.nodes.length} node(s) — ${violation.nodes[0]?.target.join(' ')} — ${violation.nodes[0]?.failureSummary?.replace(/\s+/g, ' ').slice(0, 180)}`,
    );
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test.describe('Phase 7 hardening, accessibility & observability', () => {
  test('login page sends security headers and has no serious accessibility violations', async ({
    page,
  }) => {
    const response = await page.goto('/login');
    expect(response).not.toBeNull();
    const headers = response!.headers();
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['content-security-policy']).toContain("object-src 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('camera=()');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['x-powered-by']).toBeUndefined();

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await expectNoHorizontalOverflow(page);
  });

  test('authenticated pages pass axe scans, skip link works by keyboard and the admin system page is operational', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await expectNoHorizontalOverflow(page);

    // Keyboard users can jump straight to the main content.
    await page.goto('/dashboard');
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Saltar al contenido principal' });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main-content$/);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content');

    const routes = [
      '/dashboard',
      '/members',
      '/invoices',
      '/calendar',
      '/reports',
      '/expenses',
      '/announcements',
      '/announcements/deliveries',
      '/notifications',
      '/settings/system',
    ];
    const issues: string[] = [];
    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('h1').first()).toBeVisible();
      for (const violation of await seriousViolations(page)) {
        issues.push(`${route} → ${violation}`);
      }
      await expectNoHorizontalOverflow(page);
    }
    expect(issues, `Accessibility violations:\n${issues.join('\n')}`).toEqual([]);

    // Admin observability page: job queue, deliveries, webhooks, providers, infra.
    await page.goto('/settings/system');
    await expect(page.getByRole('heading', { level: 1, name: 'Estado del sistema' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Cola de trabajos', exact: true }),
    ).toBeVisible();
    for (const title of [
      'Entregas de notificaciones',
      'Webhooks de Wompi',
      'Proveedores de notificación',
      'Infraestructura',
    ]) {
      await expect(page.locator('main').getByText(title, { exact: true })).toBeVisible();
    }
    await expect(page.getByTestId('system-provider-email')).toContainText('Correo electrónico');
    await expect(page.getByTestId('system-provider-whatsapp')).toContainText('WhatsApp');
    await expect(page.getByTestId('system-provider-sms')).toContainText('SMS');
    expect(issues).toEqual([]);
  });
});
