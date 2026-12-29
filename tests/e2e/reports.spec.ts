import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const MEMBER_PASSWORD = 'ReportsPass123!';
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

/**
 * Parse a Colombian peso display ("$ 190.000,00" or "$ 190.000" depending on the
 * ICU/CLDR data shipped with the runtime) into integer minor units (centavos).
 */
function parseCopDisplay(text: string): number {
  const cleaned = text.replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return 0;
  const major = Number.parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(major) ? Math.round(major * 100) : 0;
}

/** Read the { count, cents } of a category/method row in the expenses report tables. */
async function readExpenseReportRow(
  page: Page,
  testId: string,
  label: string,
): Promise<{ count: number; cents: number }> {
  const rows = page.getByTestId(testId).locator('tbody tr').filter({ hasText: label });
  if ((await rows.count()) === 0) return { count: 0, cents: 0 };
  const cells = await rows.first().locator('td').allInnerTexts();
  const count = Number.parseInt(cells[1] ?? '0', 10) || 0;
  return { count, cents: parseCopDisplay(cells[2] ?? '') };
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

test.describe('Phase 5 expenses, reports & dashboard', () => {
  test('finance staff records an expense with a receipt, sees it in the reports, exports CSV/PDF and the member gets a role-aware dashboard', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const vendor = `Ferretería "La Cancha" ${runId}`;
    const description = `Reparación de red ${runId}`;
    const reference = `FAC-${runId}`;
    const memberEmail = `e2e.reports.${runId}@club.test`;
    const memberFirstName = 'Mateo';
    const memberLastName = `Reportes ${runId}`;
    const memberFullName = `${memberFirstName} ${memberLastName}`;

    // 1. Admin dashboard shows the role-aware overview (quick actions, finance, agenda, operations).
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      /^(Buenos días|Buenas tardes|Buenas noches), /,
    );
    await expect(page.getByText('Acciones rápidas', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Resumen financiero', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Agenda de hoy', exact: true })).toBeVisible();
    await expect(page.getByText('Operación del club', { exact: true })).toBeVisible();
    await expect(page.getByText('Tus roles', { exact: true })).toBeVisible();
    await expect(page.getByText('Recaudado este mes', { exact: true })).toBeVisible();
    await expect(page.getByText('Gastos este mes', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Registrar gasto' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver reportes' }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Navigation exposes the new finance modules.
    const visibleNav = page.locator('nav[aria-label="Navegación principal"]:visible');
    if (!isMobileProject(testInfo)) {
      await expect(visibleNav.getByRole('link', { name: 'Gastos' })).toBeVisible();
      await expect(visibleNav.getByRole('link', { name: 'Reportes' })).toBeVisible();
    }

    // Baseline report totals before recording the expense (the dev database may hold
    // expenses from earlier runs; the assertions below check exact deltas instead of absolutes).
    await navigateViaMenu(page, testInfo, 'Reportes');
    await expect(page).toHaveURL(/\/reports$/);
    const baselineCategory = await readExpenseReportRow(
      page,
      'report-expenses-by-category',
      'Mantenimiento',
    );
    const baselineMethod = await readExpenseReportRow(
      page,
      'report-expenses-by-method',
      'Transferencia bancaria',
    );

    // 2. Record an expense with a receipt attachment.
    await navigateViaMenu(page, testInfo, 'Gastos');
    await expect(page).toHaveURL(/\/expenses$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Gastos' })).toBeVisible();
    await page.getByRole('link', { name: 'Nuevo gasto' }).click();
    await expect(page).toHaveURL(/\/expenses\/new$/);
    await page.getByLabel('Proveedor o beneficiario').fill(vendor);
    await page.locator('#expense-category').selectOption('maintenance');
    await page.getByLabel('Descripción', { exact: true }).fill(description);
    await page.getByLabel('Monto (COP)').fill('45000');
    await page.locator('#expense-method').selectOption('bank_transfer');
    await page.getByLabel('Referencia (opcional)').fill(reference);
    await page.getByLabel('Notas (opcional)').fill(`Comprobante de prueba ${runId}`);
    await page.getByLabel('Comprobante (opcional)').setInputFiles({
      name: 'recibo-red.png',
      mimeType: 'image/png',
      buffer: PNG_BYTES,
    });
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: 'Registrar gasto' }).click();
    await expect(page).toHaveURL(/\/expenses$/);

    const expenseCard = page.locator('main li').filter({ hasText: vendor }).first();
    await expect(expenseCard).toBeVisible();
    await expect(expenseCard).toContainText(description);
    await expect(expenseCard).toContainText(/45\.000(?:,00)?/);
    await expect(expenseCard).toContainText('Mantenimiento');
    await expect(expenseCard).toContainText('Transferencia bancaria');
    await expect(expenseCard).toContainText(runId);
    const receiptLink = expenseCard.getByRole('link', { name: 'Ver comprobante' });
    await expect(receiptLink).toBeVisible();
    // The receipt redirects to a signed URL and streams the uploaded PNG.
    const receiptResponse = await page.request.get((await receiptLink.getAttribute('href'))!);
    expect(receiptResponse.status()).toBe(200);
    expect(receiptResponse.headers()['content-type']).toContain('image/png');
    expect((await receiptResponse.body()).equals(PNG_BYTES)).toBe(true);
    await expectNoHorizontalOverflow(page);

    // 3. Edit the expense: the amount changes and the receipt stays linked.
    await expenseCard.getByRole('link', { name: 'Editar gasto' }).click();
    await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Comprobante actual: recibo-red.png').first()).toBeVisible();
    await page.getByLabel('Monto (COP)').fill('50000');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Gasto guardado correctamente.')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await navigateViaMenu(page, testInfo, 'Gastos');
    const editedCard = page.locator('main li').filter({ hasText: vendor }).first();
    await expect(editedCard).toContainText(/50\.000(?:,00)?/);
    await expect(editedCard.getByRole('link', { name: 'Ver comprobante' })).toBeVisible();

    // 4. Reports page: month-to-date default includes the new expense by category.
    await navigateViaMenu(page, testInfo, 'Reportes');
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Reportes' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Resumen financiero', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ingresos', exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Cartera por antigüedad', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Gastos', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Exportar', exact: true })).toBeVisible();
    // The edited expense (50,000.00 COP = 5,000,000 minor units) is reflected exactly once
    // in both the by-category and by-method tables.
    const updatedCategory = await readExpenseReportRow(
      page,
      'report-expenses-by-category',
      'Mantenimiento',
    );
    expect(updatedCategory).toEqual({
      count: baselineCategory.count + 1,
      cents: baselineCategory.cents + 5_000_000,
    });
    const updatedMethod = await readExpenseReportRow(
      page,
      'report-expenses-by-method',
      'Transferencia bancaria',
    );
    expect(updatedMethod).toEqual({
      count: baselineMethod.count + 1,
      cents: baselineMethod.cents + 5_000_000,
    });
    await expectNoHorizontalOverflow(page);

    // A date range without activity shows the empty states instead.
    await page.getByLabel('Desde').fill('2020-01-01');
    await page.getByLabel('Hasta').fill('2020-01-31');
    await page.getByRole('button', { name: 'Actualizar reportes' }).click();
    await expect(page).toHaveURL(/\/reports\?from=2020-01-01&to=2020-01-31/);
    const emptyCategoryTable = page.getByTestId('report-expenses-by-category');
    await expect(
      emptyCategoryTable.locator('tbody tr').filter({ hasText: 'Mantenimiento' }),
    ).toHaveCount(0);
    await expect(emptyCategoryTable).toContainText('Sin datos para el rango seleccionado.');
    await expect(
      page.getByRole('heading', { name: 'Resumen financiero', exact: true }),
    ).toBeVisible();

    // 5. Back to the default range: export CSV (with BOM) and the PDF summary.
    await page.goto('/reports');
    await expect(page.getByRole('heading', { level: 1, name: 'Reportes' })).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Exportar gastos CSV' }).click(),
    ]);
    const fileName = download.suggestedFilename();
    expect(fileName).toMatch(/^gastos_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
    const csvPath = await download.path();
    const csvBuffer = readFileSync(csvPath);
    expect(Array.from(csvBuffer.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = csvBuffer.toString('utf8');
    expect(csvText).toContain('Fecha,Categoría,Proveedor,Descripción');
    expect(csvText).toContain(`Ferretería ""La Cancha"" ${runId}`);
    expect(csvText).toContain(',50000.00,COP,');
    expect(csvText).toContain(reference);

    const [downloadInvoices] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Exportar facturas CSV' }).click(),
    ]);
    expect(downloadInvoices.suggestedFilename()).toMatch(/^facturas_.*\.csv$/);

    const pdfResponse = await page.request.get('/api/v1/reports/summary.pdf');
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()['content-type']).toContain('application/pdf');
    const pdfBuffer = await pdfResponse.body();
    expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // 6. A newly invited member gets the member dashboard: no finance/admin cards,
    // household agenda, payments summary and notifications placeholder.
    await page.goto('/members/new');
    await page.getByLabel('Nombres', { exact: true }).fill(memberFirstName);
    await page.getByLabel('Apellidos', { exact: true }).fill(memberLastName);
    await page.getByLabel('Fecha de nacimiento', { exact: true }).fill('1993-04-12');
    await page.getByLabel(/^Correo electrónico/).fill(memberEmail);
    await page.getByRole('button', { name: 'Crear miembro' }).click();
    await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    const linkInput = page.getByLabel('Enlace de invitación');
    await expect(linkInput).toBeVisible();
    const inviteUrl = await linkInput.inputValue();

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
    await expect(memberPage.getByRole('heading', { name: 'Mi agenda', exact: true })).toBeVisible();
    await expect(memberPage.getByText('Facturas pendientes', { exact: true })).toBeVisible();
    await expect(
      memberPage.getByText('No tienes facturas pendientes.', { exact: true }),
    ).toBeVisible();
    await expect(memberPage.getByText('Próximas clases', { exact: true }).first()).toBeVisible();
    await expect(memberPage.getByText('Próximas reservas', { exact: true }).first()).toBeVisible();
    await expect(memberPage.getByText('No tienes clases próximas.', { exact: true })).toBeVisible();
    await expect(
      memberPage.getByText('No tienes reservas próximas.', { exact: true }),
    ).toBeVisible();
    await expect(memberPage.getByText('Notificaciones', { exact: true })).toBeVisible();
    await expect(
      memberPage.getByText('Las notificaciones en la aplicación llegarán en la próxima fase.'),
    ).toBeVisible();
    await expect(memberPage.getByRole('link', { name: 'Ir a mi perfil' }).first()).toBeVisible();
    // Member-only quick actions and no staff finance/report cards.
    await expect(
      memberPage.getByRole('heading', { name: 'Resumen financiero', exact: true }),
    ).toHaveCount(0);
    await expect(memberPage.getByRole('link', { name: 'Ver reportes' })).toHaveCount(0);
    await expect(memberPage.getByRole('link', { name: 'Registrar gasto' })).toHaveCount(0);
    await expectNoHorizontalOverflow(memberPage);

    // Member cannot open staff-only finance pages.
    await memberPage.goto('/expenses');
    await expect(memberPage.getByText('Sin permiso para ver esta sección')).toBeVisible();
    await memberPage.goto('/reports');
    await expect(memberPage.getByText('Sin permiso para ver esta sección')).toBeVisible();

    await memberContext.close();
  });
});
