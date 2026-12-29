import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const PASSWORD = 'AgendaPass123!';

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

async function copyInviteLink(page: Page): Promise<string> {
  const linkInput = page.getByLabel('Enlace de invitación');
  await expect(linkInput).toBeVisible();
  const url = await linkInput.inputValue();
  expect(url).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByRole('button', { name: 'Enlace copiado' })).toBeVisible();
  return url;
}

async function acceptInvite(
  browser: Browser,
  testInfo: TestInfo,
  inviteUrl: string,
  input: { email: string; name: string; password: string },
  expectPortalText?: string,
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  const context = await newProjectContext(browser, testInfo);
  const page = await context.newPage();
  await page.goto(inviteUrl);
  await expect(page.getByText('Activa tu cuenta', { exact: true })).toBeVisible();
  await page.getByLabel('Nombre completo', { exact: true }).fill(input.name);
  await page.getByLabel('Contraseña', { exact: true }).fill(input.password);
  await page.getByLabel('Confirmar contraseña', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Crear cuenta y entrar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  if (expectPortalText)
    await expect(page.getByText(expectPortalText, { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  return { context, page };
}

async function createAndInviteMember(
  adminPage: Page,
  browser: Browser,
  testInfo: TestInfo,
  input: { firstName: string; lastName: string; email: string },
): Promise<{ memberId: string; context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  await adminPage.goto('/members/new');
  await adminPage.getByLabel('Nombres', { exact: true }).fill(input.firstName);
  await adminPage.getByLabel('Apellidos', { exact: true }).fill(input.lastName);
  await adminPage.getByLabel('Fecha de nacimiento', { exact: true }).fill('1993-06-15');
  await adminPage.getByLabel(/^Correo electrónico/).fill(input.email);
  await adminPage.getByRole('button', { name: 'Crear miembro' }).click();
  await expect(adminPage).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
  const memberId = /\/members\/([0-9a-f-]{36})$/.exec(adminPage.url())![1]!;
  await adminPage.getByRole('button', { name: 'Enviar invitación' }).click();
  const url = await copyInviteLink(adminPage);
  const accepted = await acceptInvite(
    browser,
    testInfo,
    url,
    { email: input.email, name: `${input.firstName} ${input.lastName}`, password: PASSWORD },
    'Tu portal de miembro',
  );
  return { memberId, context: accepted.context, page: accepted.page };
}

async function inviteStaff(
  adminPage: Page,
  email: string,
  role: 'coach' | 'front_desk' | 'finance',
): Promise<string> {
  await adminPage.goto('/staff');
  await adminPage.locator('#staff-invite-email').fill(email);
  await adminPage.locator('#staff-invite-role').selectOption(role);
  await adminPage.getByRole('button', { name: 'Enviar invitación' }).click();
  const linkInput = adminPage.getByLabel('Enlace de invitación');
  await expect(linkInput).toBeVisible();
  return linkInput.inputValue();
}

test.describe('Phase 3 classes, calendar and bookings', () => {
  test('staff create a court and class; members enroll, waitlist and accept an offer; court booking, conflict, block and attendance work', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const today = bogotaToday();
    const tomorrow = addDays(today, 1);
    const dayAfter = addDays(today, 2);
    const endDate = addDays(today, 14);
    const facilityName = `Cancha E2E ${runId}`;
    const programName = `Clase E2E ${runId}`;
    const member1Email = `e2e.luna.${runId}@club.test`;
    const member2Email = `e2e.sol.${runId}@club.test`;
    const coachEmail = `e2e.coach.${runId}@club.test`;
    const coachName = `Coach ${runId}`;
    const member2Name = `Sol E2E ${runId}`;

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    // 1. Admin creates a court.
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await navigateViaMenu(page, testInfo, 'Instalaciones');
    await expect(page).toHaveURL(/\/facilities$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Instalaciones' })).toBeVisible();
    await page.getByRole('link', { name: 'Nueva instalación' }).click();
    await expect(page).toHaveURL(/\/facilities\/new$/);
    await page.locator('#facility-name').fill(facilityName);
    await page.locator('#facility-fee').fill('50000');
    await page.getByRole('button', { name: 'Crear instalación' }).click();
    await expect(page).toHaveURL(/\/facilities\/[0-9a-f-]{36}$/);
    const facilityId = /\/facilities\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
    await page.goto('/facilities');
    await expect(page.locator('main').getByText(facilityName, { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Admin invites a coach.
    const coachInviteUrl = await inviteStaff(page, coachEmail, 'coach');
    const coach = await acceptInvite(browser, testInfo, coachInviteUrl, {
      email: coachEmail,
      name: coachName,
      password: PASSWORD,
    });
    const coachPage = coach.page;

    // 3. Admin creates a weekly group class (capacity 1, waitlist enabled) assigned to the court and coach.
    await navigateViaMenu(page, testInfo, 'Programas');
    await expect(page).toHaveURL(/\/programs$/);
    await page.getByRole('link', { name: 'Nuevo programa' }).click();
    await expect(page).toHaveURL(/\/programs\/new$/);
    await page.locator('#program-name').fill(programName);
    await selectByText(page, '#program-facility', facilityName);
    await selectByText(page, '#program-coach', coachName);
    await page.locator('#program-capacity').fill('1');
    await page.locator('#program-price').fill('120000');
    await page.locator('#program-start-date').fill(today);
    await page.locator('#program-end-date').fill(endDate);
    await page.locator('#program-start-time').fill('18:00');
    await page.locator('#program-end-time').fill('19:00');
    await page.getByRole('button', { name: 'Crear programa' }).click();
    await expect(page).toHaveURL(/\/programs\/[0-9a-f-]{36}$/);
    const programId = /\/programs\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
    await expect(page.getByRole('heading', { level: 1 })).toContainText(programName);
    await expect(page.locator('main').getByText('3 sesiones')).toBeVisible();
    await expect(page.locator('main').getByText(facilityName).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 4. Two members accept portal invitations.
    const member1 = await createAndInviteMember(page, browser, testInfo, {
      firstName: 'Luna',
      lastName: `E2E ${runId}`,
      email: member1Email,
    });
    const member1Page = member1.page;
    const member2 = await createAndInviteMember(page, browser, testInfo, {
      firstName: 'Sol',
      lastName: `E2E ${runId}`,
      email: member2Email,
    });
    const member2Page = member2.page;

    // 5. Member 1 finds the class in the catalog and enrolls (the single seat fills).
    await navigateViaMenu(member1Page, testInfo, 'Clases');
    await expect(member1Page).toHaveURL(/\/classes$/);
    await expect(
      member1Page.getByRole('heading', { level: 1, name: 'Clases y programas' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(member1Page);
    await member1Page
      .locator('main li')
      .filter({ hasText: programName })
      .getByRole('link', { name: 'Ver detalle e inscribirme' })
      .click();
    await expect(member1Page).toHaveURL(new RegExp(`/classes/${programId}$`));
    await expect(member1Page.getByRole('heading', { level: 1 })).toContainText(programName);
    await member1Page.getByRole('button', { name: 'Inscribirse', exact: true }).click();
    await expect(member1Page.locator('main').getByText('Inscripción activa').first()).toBeVisible();
    await expect(member1Page.locator('main').getByText('Sin cupos').first()).toBeVisible();
    await expectNoHorizontalOverflow(member1Page);

    // 6. Member 2 sees the full class and joins the waitlist.
    await navigateViaMenu(member2Page, testInfo, 'Clases');
    await member2Page
      .locator('main li')
      .filter({ hasText: programName })
      .getByRole('link', { name: 'Ver detalle e inscribirme' })
      .click();
    await expect(member2Page).toHaveURL(new RegExp(`/classes/${programId}$`));
    await expect(
      member2Page.locator('main').getByText('El programa está lleno', { exact: false }),
    ).toBeVisible();
    await member2Page.getByRole('button', { name: 'Unirse a la lista de espera' }).click();
    await expect(member2Page.locator('main').getByText('En espera').first()).toBeVisible();
    await expectNoHorizontalOverflow(member2Page);

    // 7. Member 1 cancels; member 2 receives an offer and accepts it.
    await member1Page.reload();
    await member1Page
      .locator('details summary')
      .filter({ hasText: 'Cancelar inscripción' })
      .click();
    await member1Page.getByRole('button', { name: 'Cancelar inscripción' }).click();
    // The seat is released: the active enrollment disappears and the enroll form is available again.
    await expect(member1Page.locator('main').getByText('Inscripción activa')).toHaveCount(0);
    await expect(
      member1Page.getByRole('button', { name: 'Inscribirse', exact: true }),
    ).toBeVisible();

    await member2Page.reload();
    await expect(member2Page.getByText('Ofertas de cupo', { exact: true })).toBeVisible();
    await expect(member2Page.locator('main').getByText('Aceptar oferta')).toBeVisible();
    await member2Page.getByRole('button', { name: 'Aceptar oferta' }).click();
    await expect(member2Page.locator('main').getByText('Inscripción activa').first()).toBeVisible();
    await expect(member2Page.locator('main').getByText(member2Name).first()).toBeVisible();
    await expectNoHorizontalOverflow(member2Page);

    // 8. Member 2 books the court from the calendar for tomorrow at 10:00.
    await navigateViaMenu(member2Page, testInfo, 'Calendario');
    await expect(member2Page).toHaveURL(/\/calendar/);
    await expect(member2Page.getByRole('heading', { level: 1, name: 'Mi agenda' })).toBeVisible();
    await member2Page.getByRole('link', { name: 'Nueva reserva' }).click();
    await expect(member2Page).toHaveURL(/\/bookings\/new/);
    await selectByText(member2Page, '#booking-facility', facilityName);
    await member2Page.locator('#booking-date').fill(tomorrow);
    await member2Page.locator('#booking-time').fill('10:00');
    await member2Page.getByRole('button', { name: 'Crear reserva' }).click();
    await expect(member2Page).toHaveURL(/\/calendar\?/);
    await expect(member2Page.getByText('Reserva creada correctamente.')).toBeVisible();
    await expect(member2Page.locator('main').getByText(`Reserva · ${member2Name}`)).toBeVisible();
    await expectNoHorizontalOverflow(member2Page);

    // 9. A second booking for the same court and time is rejected (physical conflict).
    await member2Page.goto(`/bookings/new?date=${tomorrow}`);
    await selectByText(member2Page, '#booking-facility', facilityName);
    await member2Page.locator('#booking-time').fill('10:00');
    await member2Page.getByRole('button', { name: 'Crear reserva' }).click();
    await expect(
      member2Page.getByText('El horario se solapa con otra reserva', { exact: false }),
    ).toBeVisible();
    await expect(member2Page).toHaveURL(/\/bookings\/new/);

    // 10. Admin blocks the court for a holiday (day after tomorrow) and members cannot book inside the block.
    await page.goto(`/calendar?date=${dayAfter}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Calendario' })).toBeVisible();
    await selectByText(page, '#block-resource', facilityName);
    await page.locator('#block-date').fill(dayAfter);
    await page.locator('#block-start').fill('08:00');
    await page.locator('#block-end').fill('20:00');
    await page.locator('#block-reason').fill(`Feriado E2E ${runId}`);
    await page.getByRole('button', { name: 'Crear bloqueo' }).click();
    await expect(page.getByText('Bloqueo creado correctamente.')).toBeVisible();
    await expect(page.locator('main').getByText(`Feriado E2E ${runId}`).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await member2Page.goto(`/bookings/new?date=${dayAfter}`);
    await selectByText(member2Page, '#booking-facility', facilityName);
    await member2Page.locator('#booking-time').fill('10:00');
    await member2Page.getByRole('button', { name: 'Crear reserva' }).click();
    await expect(
      member2Page.getByText('El horario se solapa con otra reserva', { exact: false }),
    ).toBeVisible();

    // 11. The coach opens the class from the calendar and marks attendance for the enrolled member.
    await navigateViaMenu(coachPage, testInfo, 'Calendario');
    await expect(coachPage).toHaveURL(/\/calendar/);
    const coachSessionCard = coachPage.locator('main li').filter({ hasText: programName }).first();
    await expect(coachSessionCard).toBeVisible();
    await coachSessionCard.getByRole('link', { name: 'Ver detalle' }).click();
    await expect(coachPage).toHaveURL(new RegExp(`/programs/${programId}$`));
    await expect(coachPage.getByRole('heading', { level: 1 })).toContainText(programName);
    await expect(coachPage.locator('main').getByText('Roster y asistencia')).toBeVisible();
    const presentButtons = coachPage.getByRole('button', { name: 'Presente', exact: true });
    await expect(presentButtons.first()).toBeVisible();
    await presentButtons.first().click();
    await expect(coachPage.locator('main').getByText('(Presente)').first()).toBeVisible();
    await expectNoHorizontalOverflow(coachPage);

    // 12. Staff bookings list shows the confirmed booking and the coach's attendance is visible to admin.
    await navigateViaMenu(page, testInfo, 'Reservas');
    await expect(page).toHaveURL(/\/bookings$/);
    // Filter by this run's unique facility so the assertion is independent of older dev data.
    await page.goto(`/bookings?facilityId=${facilityId}`);
    await expect(
      page
        .locator('main ul li')
        .filter({ hasText: member2Name })
        .filter({ hasText: facilityName })
        .first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.goto(`/programs/${programId}`);
    await expect(page.locator('main').getByText('Presente').first()).toBeVisible();

    await member1.context.close();
    await member2.context.close();
    await coach.context.close();
  });
});
