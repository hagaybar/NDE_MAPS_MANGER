/**
 * #84 — the Map Editor must not save a range with an empty "From" or "To".
 *
 * Before the fix, "+ Add another entry" then Save (without typing a range)
 * wrote a row with a shelf but no call-number range: the bundle invariant lets
 * it through and Primo silently drops it, so the librarian never learns why.
 *
 * Boundary: what the librarian sees (toast) and whether the save request goes
 * out at all (the PUT /api/csv network call).
 */
import { test, expect, Page } from '@playwright/test';
import { mockUsers } from '../fixtures/auth.fixture';
import { mockFixtures } from '../fixtures/map-editor-fixtures';

function createMockJwt(user: any): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const payload = {
    sub: `test-sub-${user.username}`, email: user.email, email_verified: true,
    'custom:role': user.role, 'cognito:username': user.username,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
    iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_test',
  };
  return `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(payload)}.fake-signature-for-testing`;
}

async function openMapEditorAsAdmin(page: Page, puts: string[]): Promise<void> {
  const user = mockUsers.admin;
  const token = createMockJwt(user);
  await page.addInitScript((data) => {
    Object.entries(data.storage).forEach(([k, v]) => window.sessionStorage.setItem(k, v as string));
    window.localStorage.setItem('locale', 'en');
    (window as any).__E2E_TEST_MODE__ = true;
    (window as any).__E2E_USER__ = data.user;
  }, {
    storage: {
      primo_maps_access_token: token,
      primo_maps_id_token: token,
      primo_maps_refresh_token: 'mock-refresh-token',
      primo_maps_token_expiry: String(Date.now() + 3600000),
      primo_maps_user: JSON.stringify({ username: user.username, email: user.email, role: user.role }),
    },
    user,
  });
  await mockFixtures(page);
  await page.route('**/api/csv', async (route) => {
    if (route.request().method() === 'PUT') {
      puts.push(JSON.parse(route.request().postData() || '{}').csvContent || '');
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'CSV saved successfully' }) });
    } else {
      await route.continue();
    }
  });
  await page.goto('/admin/');
  await page.waitForSelector('#nav-map-editor', { state: 'visible' });
  await page.click('#nav-map-editor');
  await page.waitForSelector('#map-canvas svg #A1', { state: 'visible', timeout: 10_000 });
  await page.click('[data-floor="1"]');
  await page.waitForFunction(() => !!document.querySelector('#A1.map-shelf'), null, { timeout: 10_000 });
  await page.evaluate(() => {
    document.querySelector('#A1')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#map-side-panel .map-panel--shelf')).toBeVisible();
}

test.describe('Map Editor: incomplete range is not saved (#84)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!testInfo.project.name.endsWith('admin'), 'admin flow');
  });

  test('added entry with empty From/To: Save is refused with a reason, nothing is sent', async ({ page }) => {
    const puts: string[] = [];
    await openMapEditorAsAdmin(page, puts);
    await page.click('#panel-add');
    await page.click('#panel-save');

    await expect(page.locator('#toast-container')).toContainText(/"From" and "To"/);
    await page.waitForTimeout(500);
    expect(puts).toHaveLength(0);
    // The entry is kept so the librarian can fill it in: Save stays available.
    await expect(page.locator('#panel-save')).toBeEnabled();
  });

  test('added entry filled in completely: Save goes through', async ({ page }) => {
    const puts: string[] = [];
    await openMapEditorAsAdmin(page, puts);
    await page.click('#panel-add');
    await page.locator('#map-side-panel [data-field="rangeStart"]').last().fill('900');
    await page.locator('#map-side-panel [data-field="rangeEnd"]').last().fill('901');
    await page.click('#panel-save');

    await expect(page.locator('#toast-container >> text=Changes saved successfully')).toBeVisible({ timeout: 5_000 });
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatch(/,900,901,A1,/);
  });
});
