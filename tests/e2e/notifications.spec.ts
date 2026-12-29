import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const MEMBER_PASSWORD = 'NotifPass123!';

function bogotaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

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

const visibleBadge = (page: Page) => page.locator('[data-testid="notification-badge"]:visible');
const visibleHeader = (page: Page) => page.locator('header:visible');

test.describe('Phase 6 notifications, announcements & preferences', () => {
  test('booking and announcements produce in-app notifications, preferences gate channels and the admin log shows sent/skipped deliveries', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const facilityName = `Cancha Avisos ${runId}`;
    const memberEmail = `e2e.notif.${runId}@club.test`;
    const memberFirstName = 'Nora';
    const memberLastName = `Avisos ${runId}`;
    const memberFullName = `${memberFirstName} ${memberLastName}`;
    const announcementTitle = `Aviso ${runId}`;
    const announcementBody = `Mensaje para el club ${runId}`;
    const today = bogotaToday();
    const tomorrow = addDays(today, 1);

    // 1. Admin creates a court and invites a new member (portal account).
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await expect(visibleHeader(page).getByRole('link', { name: /^Notificaciones/ })).toBeVisible();

    await navigateViaMenu(page, testInfo, 'Instalaciones');
    await expect(page).toHaveURL(/\/facilities$/);
    await page.getByRole('link', { name: 'Nueva instalación' }).click();
    await expect(page).toHaveURL(/\/facilities\/new$/);
    await page.locator('#facility-name').fill(facilityName);
    await page.locator('#facility-fee').fill('50000');
    await page.getByRole('button', { name: 'Crear instalación' }).click();
    await expect(page).toHaveURL(/\/facilities\/[0-9a-f-]{36}$/);

    await page.goto('/members/new');
    await page.getByLabel('Nombres', { exact: true }).fill(memberFirstName);
    await page.getByLabel('Apellidos', { exact: true }).fill(memberLastName);
    await page.getByLabel('Fecha de nacimiento', { exact: true }).fill('1993-04-12');
    await page.getByLabel(/^Correo electrónico/).fill(memberEmail);
    await page.getByRole('button', { name: 'Crear miembro' }).click();
    await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    const inviteUrl = await page.getByLabel('Enlace de invitación').inputValue();

    const memberContext = await newProjectContext(browser, testInfo);
    const memberPage = await memberContext.newPage();
    await memberPage.goto(inviteUrl);
    await expect(memberPage.getByText('Activa tu cuenta', { exact: true })).toBeVisible();
    await memberPage.getByLabel('Nombre completo', { exact: true }).fill(memberFullName);
    await memberPage.getByLabel('Contraseña', { exact: true }).fill(MEMBER_PASSWORD);
    await memberPage.getByLabel('Confirmar contraseña', { exact: true }).fill(MEMBER_PASSWORD);
    await memberPage.getByRole('button', { name: 'Crear cuenta y entrar' }).click();
    await expect(memberPage).toHaveURL(/\/dashboard$/);

    // Acceptance creates a welcome in-app notification: bell badge = 1.
    await expect(visibleBadge(memberPage)).toHaveText('1');
    await expect(
      visibleHeader(memberPage).getByRole('link', { name: 'Notificaciones, 1 sin leer' }),
    ).toBeVisible();

    // 2. Member books the court for tomorrow; the confirmation creates a second inbox notification.
    await navigateViaMenu(memberPage, testInfo, 'Calendario');
    await expect(memberPage).toHaveURL(/\/calendar/);
    await memberPage.getByRole('link', { name: 'Nueva reserva' }).click();
    await expect(memberPage).toHaveURL(/\/bookings\/new/);
    await selectByText(memberPage, '#booking-facility', facilityName);
    await memberPage.locator('#booking-date').fill(tomorrow);
    await memberPage.locator('#booking-time').fill('10:00');
    await memberPage.getByRole('button', { name: 'Crear reserva' }).click();
    await expect(memberPage).toHaveURL(/\/calendar\?/);
    await expect(memberPage.locator('main').getByText(`Reserva · ${memberFullName}`)).toBeVisible();

    // 3. Open the inbox from the bell: welcome + booking confirmation, newest first.
    await visibleHeader(memberPage)
      .getByRole('link', { name: /^Notificaciones/ })
      .click();
    await expect(memberPage).toHaveURL(/\/notifications$/);
    await expect(
      memberPage.getByRole('heading', { level: 1, name: 'Notificaciones' }),
    ).toBeVisible();
    await expect(visibleBadge(memberPage)).toHaveText('2');
    await expect(memberPage.locator('main')).toContainText('2 sin leer');
    const items = memberPage.getByTestId('notification-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Reserva confirmada');
    await expect(items.nth(0)).toContainText(facilityName);
    await expect(items.nth(1)).toContainText('bienvenida');
    await expectNoHorizontalOverflow(memberPage);

    // 4. Mark one read then all read; counts persist across reloads.
    await memberPage.getByRole('button', { name: 'Marcar como leída' }).first().click();
    await expect(memberPage.locator('main')).toContainText('1 sin leer');
    await expect(visibleBadge(memberPage)).toHaveText('1');
    await memberPage.getByRole('button', { name: 'Marcar todas como leídas' }).click();
    await expect(memberPage.locator('main')).toContainText('Sin notificaciones sin leer');
    await expect(visibleBadge(memberPage)).toHaveCount(0);
    await memberPage.reload();
    await expect(memberPage.locator('main')).toContainText('Sin notificaciones sin leer');
    await expect(visibleBadge(memberPage)).toHaveCount(0);
    await expect(memberPage.getByRole('button', { name: 'Marcar como leída' })).toHaveCount(0);
    // Unread filter shows the empty state.
    await memberPage.getByRole('link', { name: 'Sin leer', exact: true }).click();
    await expect(memberPage).toHaveURL(/\/notifications\?unread=1$/);
    await expect(memberPage.getByText('Estás al día', { exact: true })).toBeVisible();

    // 5. Preferences: announcements email off persists; essential email is locked.
    await memberPage.goto('/notifications');
    await memberPage.getByRole('link', { name: 'Preferencias de notificación' }).click();
    await expect(memberPage).toHaveURL(/\/notifications\/preferences$/);
    await expect(
      memberPage.getByRole('heading', { level: 1, name: 'Preferencias de notificación' }),
    ).toBeVisible();
    const announcementEmail = memberPage.locator('#pref-announcements-email');
    const billingEmail = memberPage.locator('#pref-billing-email');
    const billingSms = memberPage.locator('#pref-billing-sms');
    await expect(announcementEmail).toBeChecked();
    await expect(billingEmail).toBeChecked();
    await expect(billingEmail).toBeDisabled();
    await expect(billingSms).toBeEnabled();
    await expect(billingSms).not.toBeChecked();
    await announcementEmail.uncheck();
    await expectNoHorizontalOverflow(memberPage);
    await memberPage.getByRole('button', { name: 'Guardar preferencias' }).click();
    await expect(memberPage.getByText('Preferencias guardadas correctamente.')).toBeVisible();
    await memberPage.reload();
    await expect(memberPage.locator('#pref-announcements-email')).not.toBeChecked();
    await expect(memberPage.locator('#pref-announcements-in_app')).toBeChecked();
    await expectNoHorizontalOverflow(memberPage);

    // 6. Admin composes an announcement for the new member: preview, confirm and send.
    await navigateViaMenu(page, testInfo, 'Anuncios');
    await expect(page).toHaveURL(/\/announcements$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Anuncios' })).toBeVisible();
    await page.locator('#announcement-title').fill(announcementTitle);
    await page.locator('#announcement-body').fill(announcementBody);
    await page.locator('#announcement-audience').selectOption('members');
    await page.getByRole('checkbox', { name: memberFullName }).check();
    const sendButton = page.getByRole('button', { name: 'Confirmar y enviar' });
    await expect(sendButton).toBeDisabled();
    await page.getByRole('button', { name: 'Vista previa' }).click();
    const previewAlert = page
      .locator('[role="status"]')
      .filter({ hasText: 'Se notificará a 1 persona' });
    await expect(previewAlert).toBeVisible();
    await expect(previewAlert).toContainText(memberFullName);
    await expect(sendButton).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await sendButton.click();
    await expect(page.getByText('Anuncio enviado a 1 destinatario.')).toBeVisible();
    const historyCard = page
      .getByTestId('announcement-item')
      .filter({ hasText: announcementTitle })
      .first();
    await expect(historyCard).toContainText('Enviado');
    await expect(historyCard).toContainText('1 destinatario');
    await expect(historyCard).toContainText(announcementBody);
    // The form was reset after sending and a new send needs a fresh preview.
    await expect(page.locator('#announcement-title')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Confirmar y enviar' })).toBeDisabled();

    // 7. Member sees the announcement in the inbox (in-app still enabled).
    await memberPage.goto('/notifications');
    await expect(visibleBadge(memberPage)).toHaveText('1');
    const announcementItem = memberPage
      .getByTestId('notification-item')
      .filter({ hasText: announcementTitle })
      .first();
    await expect(announcementItem).toContainText(announcementBody);
    await expect(announcementItem).toContainText('Anuncios del club');
    await expect(announcementItem.getByText('Sin leer', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(memberPage);

    // 8. Admin delivery log: in-app rows sent, announcement email skipped by preference.
    await page.getByRole('link', { name: 'Registro de entregas' }).click();
    await expect(page).toHaveURL(/\/announcements\/deliveries$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Registro de entregas' }),
    ).toBeVisible();
    await expect(page.getByTestId('provider-email')).toContainText('Correo electrónico');
    await expectNoHorizontalOverflow(page);

    await page.locator('#deliveries-channel').selectOption('email');
    await page.locator('#deliveries-status').selectOption('skipped');
    await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
    await expect(page).toHaveURL(/channel=email/);
    await expect(page).toHaveURL(/status=skipped/);
    const table = page.getByTestId('deliveries-table');
    const skippedForMember = table.locator('tbody tr').filter({ hasText: memberEmail });
    await expect(skippedForMember).toHaveCount(4); // invitation, welcome, booking confirmation, announcement
    const invitationRow = skippedForMember.filter({ hasText: 'Invitación' }).first();
    await expect(invitationRow).toContainText('Omitido');
    const announcementRow = skippedForMember.filter({ hasText: 'Anuncio' }).first();
    await expect(announcementRow).toContainText('Omitido');
    await expect(announcementRow).toContainText('Desactivado por preferencia del usuario.');
    const bookingRow = skippedForMember.filter({ hasText: 'Reserva confirmada' }).first();
    await expect(bookingRow).toContainText('Omitido');
    await expect(bookingRow).toContainText('Correo no configurado');
    await expectNoHorizontalOverflow(page);

    await page.locator('#deliveries-channel').selectOption('in_app');
    await page.locator('#deliveries-status').selectOption('sent');
    await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
    await expect(page).toHaveURL(/channel=in_app/);
    await expect(page).toHaveURL(/status=sent/);
    // In-app deliveries use the user id as recipient and show the user's name.
    const sentForMember = page
      .getByTestId('deliveries-table')
      .locator('tbody tr')
      .filter({ hasText: memberFullName });
    await expect(sentForMember).toHaveCount(3);
    await expect(sentForMember.filter({ hasText: 'Anuncio' }).first()).toContainText('Enviado');
    await expect(sentForMember.filter({ hasText: 'Reserva confirmada' }).first()).toContainText(
      'Enviado',
    );

    // Members cannot open the staff announcements pages.
    await memberPage.goto('/announcements');
    await expect(memberPage.getByText('Sin permiso para ver esta sección')).toBeVisible();
    await memberPage.goto('/announcements/deliveries');
    await expect(memberPage.getByText('Sin permiso para ver esta sección')).toBeVisible();

    await memberContext.close();
  });
});
