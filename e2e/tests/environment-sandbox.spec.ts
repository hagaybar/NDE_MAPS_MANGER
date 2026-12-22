/**
 * E2E (#297, umbrella #282): the staff app opened at the practice copy's
 * (sandbox's) address shows the SANDBOX banner and sends the user to the
 * sandbox's own sign-in page, returning to the sandbox. Nothing goes to live.
 *
 * The sandbox's address is answered from the local server, so the test needs
 * no network and reaches neither copy.
 */
import { test, expect } from '@playwright/test';

const LOCAL = process.env.E2E_BASE_URL || 'http://localhost:8080';
const HOST = 'https://d29ni316d51tfx.cloudfront.net';
const SIGN_IN = 'https://primo-maps-sb-auth-d5b878.auth.us-east-1.amazoncognito.com';
const LIVE = /d3h8i7y9p8lyw7|tt3xt4tr09|\/\/primo-maps-auth\.|g9q5cPhVg|2m6raenl0h66uvb8se2crnqibu/;

test('opened at the sandbox address, the app uses the sandbox sign-in and never live', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.route(`${SIGN_IN}/**`, (route) => route.fulfill({ contentType: 'text/html', body: '<p>sandbox sign-in</p>' }));
  await page.route(`${HOST}/admin/**`, async (route) => {
    const path = new URL(route.request().url());
    const res = await page.request.get(LOCAL + path.pathname.replace(/^\/admin/, '') + path.search);
    await route.fulfill({ response: res });
  });

  await page.goto(`${HOST}/admin/index.html`);
  await expect(page.locator('#sandbox-banner')).toContainText('SANDBOX');
  await page.getByRole('button', { name: 'התחברות' }).last().click();
  await page.waitForURL(`${SIGN_IN}/**`);
  const url = new URL(page.url());
  expect(url.searchParams.get('client_id')).toBe('1bpin3ckavbnbjoim2nphvbvpi');
  expect(url.searchParams.get('redirect_uri')).toBe(`${HOST}/admin/index.html`);
  expect(requests.filter((u) => LIVE.test(u))).toEqual([]);
});
