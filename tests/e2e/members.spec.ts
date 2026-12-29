import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@tennisclub.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe123!';
const GUARDIAN_PASSWORD = 'GuardianPass123!';
const GUARDIAN2_PASSWORD = 'MadrePass123!';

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

async function goToMembers(page: Page, testInfo: TestInfo): Promise<void> {
  await navigateViaMenu(page, testInfo, 'Miembros');
  await expect(page).toHaveURL(/\/members$/);
}

async function createMember(
  page: Page,
  input: {
    firstName: string;
    lastName: string;
    birthDate: string;
    email?: string;
    document?: string;
  },
): Promise<string> {
  await page.getByRole('link', { name: 'Nuevo miembro' }).click();
  await expect(page).toHaveURL(/\/members\/new$/);
  await page.getByLabel('Nombres', { exact: true }).fill(input.firstName);
  await page.getByLabel('Apellidos', { exact: true }).fill(input.lastName);
  await page.getByLabel('Fecha de nacimiento', { exact: true }).fill(input.birthDate);
  if (input.email) {
    // Optional fields append "(opcional)" to the visible label.
    await page.getByLabel(/^Correo electrónico/).fill(input.email);
  }
  if (input.document) {
    await page.getByLabel(/^Tipo de documento/).fill('CC');
    await page.getByLabel(/^Número de documento/).fill(input.document);
  }
  await page.getByRole('button', { name: 'Crear miembro' }).click();
  await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
  const match = /\/members\/([0-9a-f-]{36})$/.exec(page.url());
  expect(match, 'profile URL should contain the member id').not.toBeNull();
  await expect(
    page.getByRole('heading', { level: 1, name: `${input.firstName} ${input.lastName}` }),
  ).toBeVisible();
  return match![1]!;
}

/** Copy the invite link shown after creating an invitation and return its URL. */
async function copyInviteLink(page: Page): Promise<string> {
  const linkInput = page.getByLabel('Enlace de invitación');
  await expect(linkInput).toBeVisible();
  const url = await linkInput.inputValue();
  expect(url).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByRole('button', { name: 'Enlace copiado' })).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toBe(url);
  return url;
}

async function acceptInvite(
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

test.describe('Phase 1 members, guardians and invitations', () => {
  test('staff creates members, links and invites guardians and the portal shows the junior', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    // Multi-context journey (staff + two invited guardians): allow more than the default 60s.
    test.setTimeout(180_000);
    const mobile = isMobileProject(testInfo);
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const adultEmail = `e2e.adult.${runId}@club.test`;
    const motherEmail = `e2e.madre.${runId}@club.test`;
    const adultName = 'Carlos Andrés Prueba Padre';
    const juniorName = 'Sofía Prueba Hija';
    const motherName = 'Marta Prueba Madre';

    // Clipboard access lets the test verify the copy-link button end to end.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    // 1. Administrator signs in and reaches the members list through role-aware navigation.
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    if (!mobile) {
      const sidebar = page.locator('aside');
      await expect(sidebar.getByRole('link', { name: 'Miembros' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Invitaciones' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Personal y roles' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Ajustes' })).toBeVisible();
    }
    await goToMembers(page, testInfo);
    await expect(page.getByRole('heading', { level: 1, name: 'Miembros' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Staff registers the adult member who will become the guardian.
    const adultId = await createMember(page, {
      firstName: 'Carlos Andrés',
      lastName: 'Prueba Padre',
      birthDate: '1985-04-12',
      email: adultEmail,
      document: `E2E-${runId}`.toUpperCase(),
    });
    await expect(page.getByText(/^Adulto · \d+$/).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 3. Staff invites the adult member from the profile; the single-use link is copyable.
    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    const adultInviteUrl = await copyInviteLink(page);
    await expectNoHorizontalOverflow(page);

    // 4. The adult accepts the invitation in a clean browser context and lands in the portal.
    const guardian = await acceptInvite(browser, testInfo, adultInviteUrl, {
      email: adultEmail,
      name: adultName,
      password: GUARDIAN_PASSWORD,
    });
    const guardianPage = guardian.page;
    if (mobile) {
      const visibleNav = guardianPage.locator('nav[aria-label="Navegación principal"]:visible');
      await expect(visibleNav.getByRole('link', { name: 'Mi perfil' })).toBeAttached();
    } else {
      const sidebar = guardianPage.locator('aside');
      await expect(sidebar.getByRole('link', { name: 'Mi perfil' })).toBeVisible();
      await expect(sidebar.getByRole('link', { name: 'Personal y roles' })).toHaveCount(0);
    }
    await navigateViaMenu(guardianPage, testInfo, 'Mi perfil');
    await expect(guardianPage).toHaveURL(/\/profile$/);
    await expect(guardianPage.getByText('Mi perfil de miembro', { exact: true })).toBeVisible();
    await expect(
      guardianPage.locator('main').getByText(adultName, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      guardianPage.getByText('No tienes menores a cargo vinculados.', { exact: false }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(guardianPage);

    // 5. Staff registers a junior member.
    await page.goto('/members');
    const juniorId = await createMember(page, {
      firstName: 'Sofía',
      lastName: 'Prueba Hija',
      birthDate: '2015-06-20',
    });
    await expect(page.getByText(/^Menor de edad · \d+$/).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 6. On the junior's family tab, staff links the existing adult member as guardian.
    await page.getByRole('link', { name: 'Familia' }).click();
    await expect(page).toHaveURL(new RegExp(`/members/${juniorId}\\?tab=family$`));
    await expect(page.locator('main').getByText('Acudientes', { exact: true })).toBeVisible();
    await page.locator('#guardian-user').selectOption({ label: `${adultName} · ${adultEmail}` });
    await page.locator('#guardian-relationship').fill('Padre');
    await page.getByRole('button', { name: 'Vincular acudiente' }).click();
    const main = page.locator('main');
    await expect(
      main.getByRole('listitem').filter({ hasText: adultName }).filter({ hasText: 'Vinculado' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 7. Staff invites a second guardian by email; the pending link is listed and the link is copyable.
    await page.locator('#guardian-invite-email').fill(motherEmail);
    await page.locator('#guardian-invite-relationship').fill('Madre');
    await page.getByRole('button', { name: 'Invitar acudiente' }).click();
    await expect(
      page.getByText('Invitación creada correctamente.', { exact: false }),
    ).toBeVisible();
    const motherInviteUrl = await copyInviteLink(page);
    await page.reload();
    await expect(
      main
        .getByRole('listitem')
        .filter({ hasText: 'Invitación pendiente' })
        .filter({ hasText: 'Madre' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 8. The second guardian accepts the invite, sees the junior in "Mi familia" and opens the profile.
    const mother = await acceptInvite(browser, testInfo, motherInviteUrl, {
      email: motherEmail,
      name: motherName,
      password: GUARDIAN2_PASSWORD,
    });
    const motherPage = mother.page;
    await navigateViaMenu(motherPage, testInfo, 'Mi perfil');
    await expect(motherPage).toHaveURL(/\/profile$/);
    const familyCard = motherPage.locator('main');
    await expect(familyCard.getByText('Mi familia', { exact: true })).toBeVisible();
    const juniorLink = familyCard.getByRole('link', { name: new RegExp(juniorName) });
    await expect(juniorLink).toBeVisible();
    await expect(juniorLink).toContainText('Acudiente · Madre');
    await expectNoHorizontalOverflow(motherPage);
    await juniorLink.click();
    await expect(motherPage).toHaveURL(new RegExp(`/members/${juniorId}$`));
    await expect(motherPage.getByRole('heading', { level: 1, name: juniorName })).toBeVisible();
    await expect(motherPage.getByText(/^Menor de edad · \d+$/).first()).toBeVisible();
    await expect(
      motherPage.getByText('Esta vista es de solo lectura.', { exact: false }),
    ).toBeVisible();
    await expect(
      motherPage.getByText('No tienes permiso para ver las notas médicas de este miembro.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      motherPage.getByText('Las notas internas solo son visibles para el personal del club.', {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(motherPage);

    // 9. The guardian's scope is limited to her own junior: other records and staff pages are blocked.
    await motherPage.goto('/members');
    await expect(motherPage.locator('main').getByText(juniorName)).toBeVisible();
    await expect(motherPage.locator('main').getByText(adultName)).toHaveCount(0);
    await motherPage.goto(`/members/${adultId}`);
    await expect(motherPage.getByText('Miembro no encontrado', { exact: true })).toBeVisible();
    await motherPage.goto('/staff');
    await expect(
      motherPage.getByText('Sin permiso para ver esta sección', { exact: true }),
    ).toBeVisible();
    await motherPage.goto('/invitations');
    await expect(
      motherPage.getByText('Sin permiso para ver esta sección', { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(motherPage);

    // 10. Staff sees both guardians linked and the accepted invitations in the history.
    await page.goto(`/members/${juniorId}?tab=family`);
    await expect(
      main.getByRole('listitem').filter({ hasText: adultName }).filter({ hasText: 'Vinculado' }),
    ).toBeVisible();
    await expect(
      main.getByRole('listitem').filter({ hasText: motherName }).filter({ hasText: 'Vinculado' }),
    ).toBeVisible();
    await page.goto('/invitations');
    const invitationList = page.locator('main');
    await expect(
      invitationList
        .getByRole('listitem')
        .filter({ hasText: adultEmail })
        .filter({ hasText: 'Aceptada' }),
    ).toBeVisible();
    await expect(
      invitationList
        .getByRole('listitem')
        .filter({ hasText: motherEmail })
        .filter({ hasText: 'Aceptada' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 11. Staff & roles lists both new accounts with the member role.
    await goToMembers(page, testInfo);
    await navigateViaMenu(page, testInfo, 'Personal y roles');
    await expect(page).toHaveURL(/\/staff$/);
    const staffList = page.locator('main');
    await expect(
      staffList
        .getByRole('listitem')
        .filter({ hasText: adultEmail })
        .filter({ hasText: adultName }),
    ).toBeVisible();
    await expect(
      staffList
        .getByRole('listitem')
        .filter({ hasText: motherEmail })
        .filter({ hasText: motherName }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await mother.context.close();
    await guardian.context.close();
  });
});
