import { test, expect, type Page } from '@playwright/test';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function login(page: Page, role: string) {
  await page.goto('/');
  await button(page, 'Sign in').click();
  await page.getByRole('dialog').getByRole('button', { name: role, exact: true }).click();
  await expect(button(page, 'Sign out')).toBeVisible();
  await expect(button(page, 'Profile')).toBeVisible();
}
test.beforeEach(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3891/_local/reset');
  expect(r.ok()).toBeTruthy();
});
test('B01 • reserve, reload, collect, hand over, confirm in a second session', async ({
  page,
  browser,
}) => {
  await login(page, 'Volunteer 1');
  await expect(button(page, 'Inventory')).toHaveCount(0);
  const card = page
    .locator('article')
    .filter({ hasText: 'bnd-001' })
    .filter({ hasText: 'Railway' });
  await card.getByRole('button', { name: 'Accept delivery' }).click();
  await expect(button(page, 'Confirm pickup')).toBeVisible();
  await page.getByText(/Plan my trip/).click();
  await button(page, 'Estimate locally').click();
  await expect(page.getByText(/straight-line estimate/)).toBeVisible();
  await expect(page.locator('details ol li').first()).toContainText('Collect at');
  await expect(page.locator('details ol li').last()).toContainText('Deliver to');
  await page.reload();
  await button(page, 'Confirm pickup').click();
  await button(page, 'Confirm handover').click();
  await expect(page.getByText('awaiting receipt', { exact: true })).toBeVisible();
  const shelter = await browser.newPage({
    baseURL: 'http://127.0.0.1:5187',
    viewport: page.viewportSize(),
  });
  await login(shelter, 'Railway shelter');
  await button(shelter, 'Deliveries').click();
  await button(shelter, 'Confirm receipt').click();
  await expect(shelter.getByText(/No deliveries to show/)).toBeVisible();
  await button(page, 'History').click();
  await button(page, 'Refresh').click();
  await expect(page.getByText('10 accepted', { exact: true })).toBeVisible();
  await expect(page.getByText('completed', { exact: true })).toBeVisible();
  await shelter.close();
});
test('B02 • intake, quantity conservation, audit export and role separation', async ({ page }) => {
  await login(page, 'Coordinator');
  await button(page, 'Inventory').click();
  await page.getByLabel('Items received').fill('21');
  await page.getByLabel('Items accepted').fill('19');
  await button(page, 'Publish stock').click();
  await expect(page.getByText(/19 items accepted/)).toBeVisible();
  await expect(page.getByText('Available bundles').locator('strong')).toHaveText('22');
  await button(page, 'Reports').click();
  await expect(page.getByText('Items accepted at intake').locator('strong')).toHaveText('19');
  const download = page.waitForEvent('download');
  await button(page, 'Export CSV').click();
  expect((await download).suggestedFilename()).toBe('blanket-run.csv');
  await button(page, 'Sign out').click();
  await expect(button(page, 'Reports')).toHaveCount(0);
});
test('B03 • guest location browser and responsive layout', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Map & locations').click();
  await expect(page.getByText('Nearby sites · relative positions')).toBeVisible();
  await page.getByRole('button', { name: 'Inspect bundles' }).first().click();
  await expect(page.getByRole('link', { name: /Directions/ })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    .toBe(true);
  await page.getByRole('button', { name: 'Find matching requests' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
test('B04 • shelter edits demand, closes and reopens across refreshes', async ({ page }) => {
  await login(page, 'Railway shelter');
  const card = page.locator('article').filter({ hasText: 'blanket' });
  await card.getByText('Edit requirement').click();
  await card.getByLabel('Total requested including receipts').fill('23');
  await card.getByRole('button', { name: 'Save request' }).click();
  await expect(card).toContainText('23 outstanding');
  page.once('dialog', (d) => d.accept());
  await card.getByRole('button', { name: 'Close request' }).click();
  await expect(card).toContainText('Closed');
  await page.reload();
  await card.getByText('Reopen requirement').click();
  await card.getByLabel('Total requested including receipts').fill('15');
  await card.getByRole('button', { name: 'Save request' }).click();
  await expect(card).toContainText('15 outstanding');
});
test('B05 • admin binds an existing volunteer to a shelter', async ({ page }) => {
  await login(page, 'Admin');
  await button(page, 'Users').click();
  const user = page.locator('details').filter({ hasText: 'volunteer2' });
  await user.locator('summary').click();
  await user.getByLabel('Role').selectOption('shelter');
  await user.getByLabel('Shelter membership').selectOption('sh-bus-stand');
  await user.getByRole('button', { name: 'Update access' }).click();
  await expect(user.locator('summary')).toContainText('shelter');
  await button(page, 'Sign out').click();
  await login(page, 'Volunteer 2');
  await expect(page.getByText('My requirements')).toBeVisible();
  await expect(
    page.locator('article').filter({ hasText: 'Interstate Bus Terminal Care' }).first(),
  ).toBeVisible();
  await expect(button(page, 'Users')).toHaveCount(0);
});

test('Sam refreshes answers and isolates private updates across sign-out', async ({ page }) => {
  await login(page, 'Volunteer 1');
  await expect(page.getByText('Local demo', { exact: true })).toHaveCount(0);
  const openSam = page.getByRole('button', { name: /Sam the Savior/ });
  const chat = page.getByRole('complementary', { name: 'Sam the Savior' });
  const log = chat.getByRole('log');
  await openSam.click();
  await chat.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(log).toContainText('20 available bundles');
  await chat.getByRole('button', { name: 'Deliveries', exact: true }).click();
  await expect(log).toContainText('No matching deliveries');
  await button(page, 'Close chatbot').click();
  const card = page
    .locator('article')
    .filter({ hasText: 'bnd-001' })
    .filter({ hasText: 'Railway' });
  await card.getByRole('button', { name: 'Accept delivery' }).click();
  await expect(button(page, 'Confirm pickup')).toBeVisible();
  await openSam.click();
  await expect(log).toContainText('19 available bundles');
  await expect(log).toContainText('bnd-001 · reserved');
  await button(page, 'Close chatbot').click();
  await button(page, 'Sign out').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  await openSam.click();
  await expect(log).not.toContainText('bnd-001');
  await chat.getByRole('textbox').fill('My deliveries');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(log).toContainText('Sign in to see');
});
