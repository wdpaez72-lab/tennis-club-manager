import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const MEMBER_PASSWORD = 'WompiPass123!';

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

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function navigateViaMenu(page: Page, testInfo: TestInfo, label: string): Promise<void> {
  if (isMobileProject(testInfo)) {
    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('link', { name: label }).click();
    await expect(drawer).toBeHidden();
  } else {
    const sidebar = page.locator('aside');
    await sidebar.getByRole('link', { name: label }).click();
  }
}

async function newProjectContext(browser: Browser, testInfo: TestInfo) {
  const use = testInfo.project.use;
  return browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
    userAgent: use.userAgent,
  });
}

async function selectByText(page: Page, selector: string, text: string) {
  const option = page.locator(`${selector} option`).filter({ hasText: text }).first();
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  await page.locator(selector).selectOption(value!);
}

test.describe('Phase 4 online payments (mock Wompi)', () => {
  test('member pays an invoice through the simulated Wompi checkout and staff see the reconciled transaction', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const planName = `Plan Wompi ${runId}`;
    const memberEmail = `e2e.wompi.${runId}@club.test`;
    const memberFirstName = 'Olivia';
    const memberLastName = `Wompi ${runId}`;
    const memberFullName = `${memberFirstName} ${memberLastName}`;

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    // 1. Admin creates a monthly plan and runs billing for a new member.
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await navigateViaMenu(page, testInfo, 'Planes');
    await page.getByRole('link', { name: 'Nuevo plan' }).click();
    await expect(page).toHaveURL(/\/plans\/new$/);
    await page.getByLabel('Nombre', { exact: true }).fill(planName);
    await page.getByLabel('Precio (COP)').fill('180000');
    await page.getByRole('button', { name: 'Crear plan' }).click();
    await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}$/);

    await page.goto('/members/new');
    await page.getByLabel('Nombres', { exact: true }).fill(memberFirstName);
    await page.getByLabel('Apellidos', { exact: true }).fill(memberLastName);
    await page.getByLabel('Fecha de nacimiento', { exact: true }).fill('1991-09-20');
    await page.getByLabel(/^Correo electrónico/).fill(memberEmail);
    await page.getByRole('button', { name: 'Crear miembro' }).click();
    await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
    const memberId = /\/members\/([0-9a-f-]{36})$/.exec(page.url())![1]!;

    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    const linkInput = page.getByLabel('Enlace de invitación');
    await expect(linkInput).toBeVisible();
    const inviteUrl = await linkInput.inputValue();
    await page.getByRole('button', { name: 'Copiar enlace' }).click();

    const memberContext = await newProjectContext(browser, testInfo);
    const memberPage = await memberContext.newPage();
    await memberPage.goto(inviteUrl);
    await expect(memberPage.getByText('Activa tu cuenta', { exact: true })).toBeVisible();
    await memberPage.getByLabel('Nombre completo', { exact: true }).fill(memberFullName);
    await memberPage.getByLabel('Contraseña', { exact: true }).fill(MEMBER_PASSWORD);
    await memberPage.getByLabel('Confirmar contraseña', { exact: true }).fill(MEMBER_PASSWORD);
    await memberPage.getByRole('button', { name: 'Crear cuenta y entrar' }).click();
    await expect(memberPage).toHaveURL(/\/dashboard$/);
    await expect(memberPage.getByText('Tu portal de miembro', { exact: true })).toBeVisible();

    await page.goto(`/members/${memberId}?tab=billing`);
    await selectByText(page, '#sub-plan', planName);
    await page.getByRole('button', { name: 'Asignar membresía' }).click();
    await expect(page).toHaveURL(new RegExp(`/members/${memberId}\\?tab=billing$`));
    await expect(page.locator('main').getByText(planName).first()).toBeVisible();

    await navigateViaMenu(page, testInfo, 'Cobranza');
    await page.getByRole('button', { name: 'Ejecutar cobranza ahora' }).click();
    await expect(page.getByText(/Cobranza ejecutada: \d+ factura/)).toBeVisible();

    // 2. Member opens the unpaid invoice and starts the online checkout.
    await navigateViaMenu(memberPage, testInfo, 'Facturación');
    await expect(memberPage).toHaveURL(/\/invoices$/);
    const invoiceLink = memberPage
      .locator('main a[href*="/invoices/"]')
      .filter({ hasText: 'FAC-' })
      .first();
    await expect(invoiceLink).toBeVisible();
    const href = await invoiceLink.getAttribute('href');
    const invoiceId = /\/invoices\/([0-9a-f-]{36})/.exec(href ?? '')![1]!;
    await invoiceLink.click();
    await expect(memberPage).toHaveURL(new RegExp(`/invoices/${invoiceId}$`));
    await expect(memberPage.getByTestId('invoice-status')).toContainText('Emitida');
    await expect(memberPage.getByTestId('invoice-balance')).toContainText('180.000');
    const payButton = memberPage.getByRole('button', { name: 'Pagar en línea' });
    await expect(payButton).toBeVisible();
    await expect(payButton).toBeEnabled();
    await expectNoHorizontalOverflow(memberPage);
    await payButton.click();

    // 3. Simulated Wompi checkout approves the payment and redirects to the result page.
    await expect(memberPage).toHaveURL(/\/payments\/result\?reference=/);
    await expect(
      memberPage.getByRole('heading', { level: 1, name: 'Resultado del pago' }),
    ).toBeVisible();
    await expect(
      memberPage.locator('main').getByText('Pago aprobado', { exact: true }),
    ).toBeVisible();
    await expect(memberPage.getByTestId('wompi-status')).toContainText('Aprobada');
    await expect(memberPage.locator('main')).toContainText('180.000');
    await expectNoHorizontalOverflow(memberPage);
    const receiptNumbers = await memberPage
      .locator('main')
      .getByText(/^REC-\d+$/)
      .allInnerTexts();
    expect(receiptNumbers.length).toBeGreaterThanOrEqual(1);
    const receiptNumber = receiptNumbers[receiptNumbers.length - 1]!;

    // 4. Receipt page shows the Wompi payment and PDF is available.
    await memberPage.getByRole('link', { name: 'Ver recibo' }).click();
    await expect(memberPage).toHaveURL(/\/payments\/[0-9a-f-]{36}\/receipt$/);
    await expect(memberPage.getByText('Recibo de pago', { exact: true })).toBeVisible();
    await expect(memberPage.locator('article')).toContainText(receiptNumber);
    await expect(memberPage.locator('article')).toContainText('Wompi');
    const receiptPdf = await memberPage.request.get(
      (await memberPage.getByRole('link', { name: 'Descargar PDF' }).getAttribute('href'))!,
    );
    expect(receiptPdf.status()).toBe(200);
    expect(receiptPdf.headers()['content-type']).toContain('application/pdf');

    // 5. Invoice is marked paid with no balance.
    await memberPage.goto(`/invoices/${invoiceId}`);
    await expect(memberPage.getByTestId('invoice-status')).toContainText('Pagada');
    await expect(memberPage.getByTestId('invoice-balance')).toContainText('0');
    await expect(memberPage.locator('main')).toContainText(receiptNumber);
    await expect(memberPage.locator('main')).toContainText('Wompi');
    await expectNoHorizontalOverflow(memberPage);

    // 6. Staff transactions/reconciliation page shows the approved transaction and webhook event.
    await navigateViaMenu(page, testInfo, 'Pagos');
    await expect(page).toHaveURL(/\/payments$/);
    await page.getByRole('link', { name: 'Pagos en línea (Wompi)' }).click();
    await expect(page).toHaveURL(/\/payments\/wompi$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Pagos en línea (Wompi)' }),
    ).toBeVisible();
    const transactionCard = page
      .locator('main li')
      .filter({ hasText: memberFullName })
      .filter({ hasText: 'Aprobada' })
      .first();
    await expect(transactionCard).toBeVisible();
    await expect(transactionCard).toContainText('180.000');
    await expect(transactionCard.getByRole('link', { name: 'Ver recibo' })).toBeVisible();
    await expect(page.locator('main').getByText('Eventos de webhook recientes')).toBeVisible();
    await expect(page.locator('main').getByText('Válida').first()).toBeVisible();
    await expect(page.locator('main').getByText('approved').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await memberContext.close();
  });
});
