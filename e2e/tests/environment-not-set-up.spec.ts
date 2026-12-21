/**
 * E2E (#284, part 1 of #282, the practice copy): the staff app opened at an
 * address its settings do not list shows a plain "not set up" notice in
 * Hebrew and English, and does not start: no sign-in redirect, no request to
 * the live server or the live public maps.
 *
 * 127.0.0.1 reaches the same local server as localhost, but only "localhost"
 * is listed in admin/environment.js, so it stands in for an unknown address.
 */
import { test, expect } from '@playwright/test';

const PORT = new URL(process.env.E2E_BASE_URL || 'http://localhost:8080').port || '8080';

test('an unknown address shows the not-set-up notice and the app does not start', async ({ page }) => {
  const liveRequests: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (/execute-api|cloudfront\.net|amazoncognito/.test(u)) liveRequests.push(u);
  });

  await page.goto(`http://127.0.0.1:${PORT}/`);
  await expect(page.locator('#not-set-up')).toBeVisible();
  await expect(page.locator('#not-set-up')).toContainText('not set up');
  await expect(page.locator('#not-set-up')).toContainText('אינו מוגדר');
  // Give any start-up code a moment to (wrongly) run.
  await page.waitForTimeout(500);
  expect(page.url()).toContain('127.0.0.1');
  await expect(page.locator('#nav-map-editor')).toHaveCount(0);
  expect(liveRequests).toEqual([]);
});
