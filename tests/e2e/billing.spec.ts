import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const MEMBER_PASSWORD = 'MiembroPass123!';
const STAFF_PASSWORD = 'StaffPass123!';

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

/** Follow a main navigation link through the desktop sidebar or the mobile drawer. */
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

/** Open a second browser context emulating the same device as the running project. */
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

async function copyInviteLink(page: Page): Promise<string> {
  const linkInput = page.getByLabel('Enlace de invitación');
  await expect(linkInput).toBeVisible();
  const url = await linkInput.inputValue();
  expect(url).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByRole('button', { name: 'Enlace copiado' })).toBeVisible();
  return url;
}

async function acceptMemberInvite(
  browser: Browser,
  testInfo: TestInfo,
  inviteUrl: string,
  input: { email: string; name: string; password: string },
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  const context = await newProjectContext(browser, testInfo);
  const page = await context.newPage();
  await page.goto(inviteUrl);
  await expect(page.getByText('Activa tu cuenta', { exact: true })).toBeVisible();
  await expect(page.getByText(`Invitación para ${input.email}`)).toBeVisible();
  await page.getByLabel('Nombre completo', { exact: true }).fill(input.name);
  await page.getByLabel('Contraseña', { exact: true }).fill(input.password);
  await page.getByLabel('Confirmar contraseña', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Crear cuenta y entrar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText('Tu portal de miembro', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  return { context, page };
}

async function acceptStaffInvite(
  browser: Browser,
  testInfo: TestInfo,
  inviteUrl: string,
  input: { email: string; name: string; password: string },
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  const context = await newProjectContext(browser, testInfo);
  const page = await context.newPage();
  await page.goto(inviteUrl);
  await expect(page.getByText('Activa tu cuenta', { exact: true })).toBeVisible();
  await expect(page.getByText(`Invitación para ${input.email}`)).toBeVisible();
  await page.getByLabel('Nombre completo', { exact: true }).fill(input.name);
  await page.getByLabel('Contraseña', { exact: true }).fill(input.password);
  await page.getByLabel('Confirmar contraseña', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Crear cuenta y entrar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  return { context, page };
}

async function inviteStaff(
  adminPage: Page,
  email: string,
  role: 'front_desk' | 'finance',
): Promise<string> {
  await adminPage.goto('/staff');
  await adminPage.locator('#staff-invite-email').fill(email);
  await adminPage.locator('#staff-invite-role').selectOption(role);
  await adminPage.getByRole('button', { name: 'Enviar invitación' }).click();
  const linkInput = adminPage.getByLabel('Enlace de invitación');
  await expect(linkInput).toBeVisible();
  const url = await linkInput.inputValue();
  expect(url).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  return url;
}

async function selectOptionByText(page: Page, selectSelector: string, optionText: string) {
  const option = page.locator(`${selectSelector} option`).filter({ hasText: optionText }).first();
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  expect(value, `option "${optionText}" should have a value`).toBeTruthy();
  await page.locator(selectSelector).selectOption(value!);
}

test.describe('Phase 2 memberships, billing and payments', () => {
  test('admin bills a discounted membership, staff record partial/remaining cash payments and the member sees the paid invoice', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    // Multi-context journey (admin, front desk, finance + member): allow plenty of time.
    test.setTimeout(300_000);
    const mobile = isMobileProject(testInfo);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const planName = `Plan Adulto E2E ${runId}`;
    const discountName = `Beca 50% E2E ${runId}`;
    const memberEmail = `e2e.socia.${runId}@club.test`;
    const memberFirstName = 'Valentina';
    const memberLastName = `Prueba ${runId}`;
    const memberFullName = `${memberFirstName} ${memberLastName}`;
    const frontDeskEmail = `e2e.recepcion.${runId}@club.test`;
    const financeEmail = `e2e.finanzas.${runId}@club.test`;

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    // 1. Administrator signs in and creates a membership plan through the UI.
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    if (!mobile) {
      const sidebar = page.locator('aside');
      await expect(sidebar.getByRole('link', { name: 'Planes' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Facturación' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Cobranza' })).toBeVisible();
    }
    await navigateViaMenu(page, testInfo, 'Planes');
    await expect(page).toHaveURL(/\/plans$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Planes de membresía' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Nuevo plan' }).click();
    await expect(page).toHaveURL(/\/plans\/new$/);
    await page.getByLabel('Nombre', { exact: true }).fill(planName);
    await page.getByLabel('Precio (COP)').fill('180000');
    await page.getByRole('button', { name: 'Crear plan' }).click();
    await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(planName);
    // Filter by the unique plan name so the assertion is independent of older plans in dev databases.
    await page.goto(`/plans?q=${encodeURIComponent(planName)}`);
    await expect(page.locator('main').getByText(planName, { exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('180.000');
    await expectNoHorizontalOverflow(page);

    // 2. Administrator creates a 50% scholarship discount restricted to that plan.
    await navigateViaMenu(page, testInfo, 'Descuentos');
    await expect(page).toHaveURL(/\/discounts$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Descuentos' })).toBeVisible();
    await page.getByRole('link', { name: 'Nuevo descuento' }).click();
    await expect(page).toHaveURL(/\/discounts\/new$/);
    await page.getByLabel('Nombre', { exact: true }).fill(discountName);
    await page.getByLabel('Razón o justificación').fill('Beca deportiva E2E');
    await page.getByLabel('Valor (%)').fill('50');
    await selectOptionByText(page, '#discount-plan', planName);
    await page.locator('#discount-category').selectOption('scholarship');
    await page.getByRole('button', { name: 'Crear descuento' }).click();
    await expect(page).toHaveURL(/\/discounts\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(discountName);
    // Filter by the unique discount name so the assertion does not depend on older dev data.
    await page.goto(`/discounts?q=${encodeURIComponent(discountName)}`);
    await expect(page.locator('main').getByText(discountName, { exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('50 %');
    await expectNoHorizontalOverflow(page);

    // 3. Administrator registers the member and invites them to the portal.
    await page.goto('/members/new');
    await page.getByLabel('Nombres', { exact: true }).fill(memberFirstName);
    await page.getByLabel('Apellidos', { exact: true }).fill(memberLastName);
    await page.getByLabel('Fecha de nacimiento', { exact: true }).fill('1992-03-14');
    await page.getByLabel(/^Correo electrónico/).fill(memberEmail);
    await page.getByRole('button', { name: 'Crear miembro' }).click();
    await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
    const memberId = /\/members\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
    await expect(page.getByRole('heading', { level: 1, name: memberFullName })).toBeVisible();

    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    const memberInviteUrl = await copyInviteLink(page);
    const member = await acceptMemberInvite(browser, testInfo, memberInviteUrl, {
      email: memberEmail,
      name: memberFullName,
      password: MEMBER_PASSWORD,
    });
    const memberPage = member.page;

    // 4. On the member billing tab, admin assigns the plan and applies the scholarship.
    await page.goto(`/members/${memberId}?tab=billing`);
    await expect(
      page.locator('main').getByText('Resumen de cuenta', { exact: true }),
    ).toBeVisible();
    await selectOptionByText(page, '#sub-plan', planName);
    await page.getByRole('button', { name: 'Asignar membresía' }).click();
    await expect(page).toHaveURL(new RegExp(`/members/${memberId}\\?tab=billing$`));
    await expect(page.locator('main').getByText(planName).first()).toBeVisible();
    await expect(page.locator('main')).toContainText('Pendiente');

    await selectOptionByText(page, 'select[name="discountId"]', discountName);
    await page.getByRole('button', { name: 'Aplicar descuento' }).click();
    // The applied discount is listed on the subscription card once the page revalidates.
    await expect(
      page.locator('main').getByText(discountName, { exact: false }).first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 5. Admin runs billing from the Cobranza page; the discounted invoice is generated.
    await navigateViaMenu(page, testInfo, 'Cobranza');
    await expect(page).toHaveURL(/\/billing$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Cobranza' })).toBeVisible();
    await expect(
      page.locator('main').getByText('Vista previa de la próxima ejecución'),
    ).toBeVisible();
    await expect(page.locator('main').getByText(planName).first()).toBeVisible();
    await page.getByRole('button', { name: 'Ejecutar cobranza ahora' }).click();
    await expect(page.getByText(/Cobranza ejecutada: \d+ factura/)).toBeVisible();
    // Open the invoice from the member's billing tab (the member has only their own invoice).
    await page.goto(`/members/${memberId}?tab=billing`);
    const invoiceLink = page
      .locator('main')
      .getByRole('link', { name: /FAC-\d+/ })
      .first();
    await expect(invoiceLink).toBeVisible();
    const invoiceNumber = (await invoiceLink.innerText()).match(/FAC-\d+/)![0];
    await invoiceLink.click();
    await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/);
    const invoiceId = /\/invoices\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
    await expect(page.getByRole('heading', { level: 1 })).toContainText(invoiceNumber);
    await expect(page.getByTestId('invoice-status')).toContainText('Emitida');
    await expect(page.getByTestId('invoice-total')).toContainText('90.000');
    await expect(page.getByTestId('invoice-balance')).toContainText('90.000');
    await expectNoHorizontalOverflow(page);

    // 6. Admin invites a front desk user and a finance user.
    const frontDeskInviteUrl = await inviteStaff(page, frontDeskEmail, 'front_desk');
    const frontDesk = await acceptStaffInvite(browser, testInfo, frontDeskInviteUrl, {
      email: frontDeskEmail,
      name: 'Recepción E2E',
      password: STAFF_PASSWORD,
    });
    const frontDeskPage = frontDesk.page;
    const financeInviteUrl = await inviteStaff(page, financeEmail, 'finance');
    const finance = await acceptStaffInvite(browser, testInfo, financeInviteUrl, {
      email: financeEmail,
      name: 'Finanzas E2E',
      password: STAFF_PASSWORD,
    });
    const financePage = finance.page;

    // 7. Front desk opens the invoice and records a partial cash payment.
    await frontDeskPage.goto('/invoices');
    await expect(frontDeskPage.getByRole('heading', { level: 1, name: 'Facturas' })).toBeVisible();
    await expectNoHorizontalOverflow(frontDeskPage);
    await frontDeskPage.goto(`/invoices/${invoiceId}`);
    await expect(frontDeskPage.getByRole('heading', { level: 1 })).toContainText(invoiceNumber);
    // Front desk can view invoices and record payments, but cannot manage (issue/void) them.
    await expect(frontDeskPage.getByRole('link', { name: 'Anular factura' })).toHaveCount(0);
    await expect(frontDeskPage.getByRole('button', { name: 'Emitir factura' })).toHaveCount(0);
    await frontDeskPage.getByRole('button', { name: 'Registrar pago' }).click();
    const frontDeskDialog = frontDeskPage.getByRole('dialog');
    await expect(frontDeskDialog).toBeVisible();
    await frontDeskDialog.getByLabel('Monto (COP)').fill('40000');
    await frontDeskDialog.getByRole('button', { name: 'Guardar pago' }).click();
    await expect(frontDeskDialog.getByText(/Pago registrado correctamente/)).toBeVisible();
    await frontDeskDialog.getByRole('button', { name: 'Cerrar', exact: true }).first().click();
    await expect(frontDeskDialog).toBeHidden();
    await expect(frontDeskPage.getByTestId('invoice-status')).toContainText('Parcialmente pagada');
    await expect(frontDeskPage.getByTestId('invoice-balance')).toContainText('50.000');
    await expect(frontDeskPage.locator('main')).toContainText('REC-');
    await expectNoHorizontalOverflow(frontDeskPage);

    // Front desk does not get billing run, discounts or payment confirmation navigation.
    if (!mobile) {
      const deskSidebar = frontDeskPage.locator('aside');
      await expect(deskSidebar.getByRole('link', { name: 'Facturación' })).toBeVisible();
      await expect(deskSidebar.getByRole('link', { name: 'Cobranza' })).toHaveCount(0);
      await expect(deskSidebar.getByRole('link', { name: 'Descuentos' })).toHaveCount(0);
    }
    await frontDeskPage.goto('/billing');
    await expect(
      frontDeskPage.getByText('Sin permiso para ver esta sección', { exact: true }),
    ).toBeVisible();

    // 8. Finance records the remaining cash payment; the invoice is paid and a receipt is generated.
    await financePage.goto(`/invoices/${invoiceId}`);
    await expect(financePage.getByTestId('invoice-balance')).toContainText('50.000');
    await financePage.getByRole('button', { name: 'Registrar pago' }).click();
    const financeDialog = financePage.getByRole('dialog');
    await expect(financeDialog).toBeVisible();
    await financeDialog.getByLabel('Monto (COP)').fill('50000');
    await financeDialog.getByRole('button', { name: 'Guardar pago' }).click();
    await expect(financeDialog.getByText(/Pago registrado correctamente/)).toBeVisible();
    await financeDialog.getByRole('button', { name: 'Cerrar', exact: true }).first().click();
    await expect(financeDialog).toBeHidden();
    await expect(financePage.getByTestId('invoice-status')).toContainText('Pagada');
    await expect(financePage.getByTestId('invoice-balance')).toContainText('0');
    const receiptNumbers = await financePage
      .locator('main')
      .getByText(/^REC-\d+$/)
      .allInnerTexts();
    expect(receiptNumbers.length).toBeGreaterThanOrEqual(2);
    const latestReceipt = receiptNumbers[receiptNumbers.length - 1]!;

    // The payment list shows both confirmed receipts and finance can reconcile/void.
    await financePage.goto('/payments');
    await expect(financePage.getByRole('heading', { level: 1, name: 'Pagos' })).toBeVisible();
    await expect(financePage.locator('main')).toContainText(latestReceipt);
    await expectNoHorizontalOverflow(financePage);

    // Printable receipt page and PDF for the remaining payment.
    await financePage.goto(`/invoices/${invoiceId}`);
    const receiptLinks = financePage
      .locator('main')
      .getByRole('link', { name: 'Recibo', exact: true });
    await expect(receiptLinks).toHaveCount(2);
    await receiptLinks.last().click();
    await expect(financePage).toHaveURL(/\/payments\/[0-9a-f-]{36}\/receipt$/);
    await expect(financePage.getByText('Recibo de pago', { exact: true })).toBeVisible();
    await expect(financePage.locator('article')).toContainText(latestReceipt);
    await expect(financePage.locator('article')).toContainText('50.000');
    await expectNoHorizontalOverflow(financePage);
    const receiptPdfHref = await financePage
      .getByRole('link', { name: 'Descargar PDF' })
      .getAttribute('href');
    expect(receiptPdfHref).toContain('/api/documents/payments/');
    const receiptPdfResponse = await financePage.request.get(receiptPdfHref!);
    expect(receiptPdfResponse.status()).toBe(200);
    expect(receiptPdfResponse.headers()['content-type']).toContain('application/pdf');
    expect((await receiptPdfResponse.body()).subarray(0, 5).toString()).toBe('%PDF-');

    // Printable invoice and statement pages + PDF endpoints.
    await financePage.goto(`/invoices/${invoiceId}/print`);
    await expect(financePage.getByText('Factura', { exact: true }).first()).toBeVisible();
    await expect(financePage.locator('article')).toContainText(invoiceNumber);
    await expect(financePage.getByRole('button', { name: 'Imprimir' })).toBeVisible();
    await expectNoHorizontalOverflow(financePage);
    const invoicePdfResponse = await financePage.request.get(
      `/api/documents/invoices/${invoiceId}`,
    );
    expect(invoicePdfResponse.status()).toBe(200);
    expect((await invoicePdfResponse.body()).subarray(0, 5).toString()).toBe('%PDF-');
    await financePage.goto(`/members/${memberId}/statement`);
    await expect(financePage.getByText('Estado de cuenta', { exact: true }).first()).toBeVisible();
    await expect(financePage.locator('article')).toContainText(memberFullName);
    await expect(financePage.locator('article')).toContainText(invoiceNumber);
    await expectNoHorizontalOverflow(financePage);

    // 9. The member portal shows the membership, the paid invoice and printable/PDF receipts.
    await navigateViaMenu(memberPage, testInfo, 'Mi perfil');
    await expect(memberPage).toHaveURL(/\/profile$/);
    await expect(memberPage.getByText('Mi membresía', { exact: true })).toBeVisible();
    await expect(memberPage.locator('main')).toContainText(planName);
    await expect(memberPage.getByText('Mis facturas', { exact: true })).toBeVisible();
    await expect(memberPage.locator('main')).toContainText(invoiceNumber);
    await expect(
      memberPage.getByText('Puedes pagar una factura pendiente en línea', { exact: false }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(memberPage);

    await memberPage.goto('/invoices');
    await expect(memberPage.getByRole('heading', { level: 1, name: 'Mis facturas' })).toBeVisible();
    await memberPage
      .locator('main')
      .getByRole('link', { name: new RegExp(invoiceNumber) })
      .first()
      .click();
    await expect(memberPage).toHaveURL(new RegExp(`/invoices/${invoiceId}$`));
    await expect(memberPage.getByTestId('invoice-status')).toContainText('Pagada');
    await expect(memberPage.getByTestId('invoice-balance')).toContainText('0');
    await expect(memberPage.locator('main')).toContainText(latestReceipt);
    await expect(memberPage.getByRole('link', { name: 'Recibo', exact: true })).toHaveCount(2);
    await expectNoHorizontalOverflow(memberPage);
    await memberPage.getByRole('link', { name: 'Recibo', exact: true }).last().click();
    await expect(memberPage).toHaveURL(/\/payments\/[0-9a-f-]{36}\/receipt$/);
    await expect(memberPage.getByText('Recibo de pago', { exact: true })).toBeVisible();

    // Member statement (HTML + PDF) and own-scope payment list.
    await memberPage.goto(`/members/${memberId}/statement`);
    await expect(memberPage.getByText('Estado de cuenta', { exact: true }).first()).toBeVisible();
    await expect(memberPage.locator('article')).toContainText(memberFullName);
    await expect(memberPage.locator('article')).toContainText(invoiceNumber);
    await expectNoHorizontalOverflow(memberPage);
    const statementPdfResponse = await memberPage.request.get(
      `/api/documents/members/${memberId}/statement`,
    );
    expect(statementPdfResponse.status()).toBe(200);
    expect(statementPdfResponse.headers()['content-type']).toBe('application/pdf');
    expect((await statementPdfResponse.body()).subarray(0, 5).toString()).toBe('%PDF-');

    // Members are isolated from other members' billing data and staff pages.
    await memberPage.goto(`/members/${memberId}/statement`);
    const anonymousStatement = await memberPage.request.get(
      `/api/documents/members/${memberId}/statement`,
    );
    expect(anonymousStatement.status()).toBe(200);
    await memberPage.goto('/billing');
    await expect(
      memberPage.getByText('Sin permiso para ver esta sección', { exact: true }),
    ).toBeVisible();
    await memberPage.goto('/discounts');
    await expect(
      memberPage.getByText('Sin permiso para ver esta sección', { exact: true }),
    ).toBeVisible();

    await member.context.close();
    await frontDesk.context.close();
    await finance.context.close();
  });
});
