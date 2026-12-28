import { test, expect } from '../fixtures/auth.fixture';

/**
 * #305: leaving the CSV Editor with unsaved changes asks first, whichever way
 * the user leaves. Needs a repo-root server (like map-editor*.spec.ts).
 */
const CSV = [
  'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe',
  'TAU,תל אביב,Stacks,מאגר,100,199,S1,d,ד,0,one,one,,',
].join('\n');
const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="S1" data-map-object="shelf" x="10" y="10" width="40" height="40"/></svg>';

test.beforeEach(async ({ page, loginAsAdmin }) => {
  await page.route(/^https:\/\//, (r) => {
    const url = r.request().url();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers });
    if (r.request().method() === 'PUT') return r.fulfill({ headers, json: { success: true } });
    if (url.includes('mapping.csv')) return r.fulfill({ headers, contentType: 'text/csv', body: CSV });
    if (/floor_\d\.svg/.test(url)) return r.fulfill({ headers, contentType: 'image/svg+xml', body: FLOOR });
    return r.fulfill({ status: 200, headers, body: '' });
  });
  await loginAsAdmin();
  await page.goto('/admin/');
  await page.click('#nav-csv');
  await expect(page.locator('#csv-table input[data-column="shelfLabel"]')).toHaveValue('one');
});

const SCREENS = ['csv', 'svg', 'versions', 'users', 'location-editor', 'map-editor', 'errors'];

test('every screen button asks; staying keeps the change, leaving opens the screen', async ({ page }) => {
  const label = page.locator('#csv-table input[data-column="shelfLabel"]');
  await label.fill('one NEW');
  const asked: string[] = [];
  let leave = false;
  page.on('dialog', (d) => { asked.push(d.type()); return leave ? d.accept() : d.dismiss(); });

  for (const screen of SCREENS) {
    await page.click(`#nav-${screen}`);
    await expect(label).toHaveValue('one NEW');
    await expect(page.locator('#csv-editor')).toBeVisible();
  }
  expect(asked).toEqual(SCREENS.map(() => 'confirm'));

  leave = true;
  await page.click('#nav-errors');
  await expect(page.locator('#errors-dashboard')).toBeVisible();
  await page.click('#nav-csv'); // nothing unsaved any more: no question
  await expect(label).toHaveValue('one');
  await expect(page.locator('#btn-save')).toBeDisabled();
  expect(asked).toHaveLength(SCREENS.length + 1);
});

test('after a save, changing screens asks nothing', async ({ page }) => {
  let asked = 0;
  page.on('dialog', (d) => { asked += 1; return d.accept(); });
  await page.locator('#csv-table input[data-column="shelfLabel"]').fill('one NEW');
  await page.click('#btn-save');
  await expect(page.locator('#btn-save')).toBeDisabled();
  await expect(page.locator('#btn-save .animate-spin')).toHaveCount(0);
  await page.click('#nav-errors');
  await expect(page.locator('#errors-dashboard')).toBeVisible();
  expect(asked).toBe(0);
});

test('signing out asks before the sign-in is dropped', async ({ page }) => {
  const label = page.locator('#csv-table input[data-column="shelfLabel"]');
  await label.fill('one NEW');
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); return d.dismiss(); });
  await page.locator('[data-testid="user-menu-toggle"]').click();
  await page.click('[data-testid="logout-button"]');
  await expect(label).toHaveValue('one NEW');
  expect(asked).toEqual(['confirm']);
  await expect(page.locator('[data-testid="logout-button"]')).toHaveCount(1); // still signed in
});

test('reloading the page asks', async ({ page }) => {
  await page.locator('#csv-table input[data-column="shelfLabel"]').fill('one NEW');
  const dialog = page.waitForEvent('dialog', { timeout: 5000 });
  page.reload().catch(() => {});
  const d = await dialog;
  expect(d.type()).toBe('beforeunload');
  await d.accept();
});
