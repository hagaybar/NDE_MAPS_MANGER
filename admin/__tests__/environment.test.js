/**
 * @jest-environment jsdom
 *
 * Issue #284 (part 1 of #282, the practice copy): the staff app takes its
 * server address, public-map address and login settings from one settings
 * file, chosen by the exact web address it was opened at; an unknown address
 * shows a plain "not set up" page instead of starting; the copy shows a
 * SANDBOX banner.
 *
 * Boundaries: what the settings module answers for an address, what the page
 * shows (DOM), and the source files themselves (no live value elsewhere).
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { resolveCopy, applyEnvironment, environment } from '../environment.js';

const LIVE_HOST = 'd3h8i7y9p8lyw7.cloudfront.net';
const LIVE_VALUES = [
  'd3h8i7y9p8lyw7.cloudfront.net',
  'tt3xt4tr09.execute-api.us-east-1.amazonaws.com',
  'us-east-1_g9q5cPhVg',
  '2m6raenl0h66uvb8se2crnqibu',
  'primo-maps-auth.auth.us-east-1.amazoncognito.com',
];

describe('the web address chooses the copy (#284)', () => {
  test('the live address gets the live values', () => {
    const c = resolveCopy(LIVE_HOST);
    expect(c.name).toBe('live');
    expect(c.apiEndpoint).toBe('https://tt3xt4tr09.execute-api.us-east-1.amazonaws.com/prod');
    expect(c.publicUrl).toBe('https://d3h8i7y9p8lyw7.cloudfront.net');
    expect(c.userPoolId).toBe('us-east-1_g9q5cPhVg');
    expect(c.redirectUri).toBe('https://d3h8i7y9p8lyw7.cloudfront.net/admin/index.html');
    expect(c.sandbox).toBe(false);
  });

  test('a developer machine (localhost) gets the live values, listed explicitly (option A)', () => {
    const c = resolveCopy('localhost');
    expect(c.name).toBe('live');
    expect(c.apiEndpoint).toBe('https://tt3xt4tr09.execute-api.us-east-1.amazonaws.com/prod');
    expect(c.redirectUri).toBe('http://localhost:8080/');
  });

  test.each([
    ['an unknown address', 'example.org'],
    ['the live address with something in front', 'evil-d3h8i7y9p8lyw7.cloudfront.net'],
    ['the live address with something after it', 'd3h8i7y9p8lyw7.cloudfront.net.example.org'],
    ['another address on the same cache network', 'x9y8z7.cloudfront.net'],
    ['a local address that is not localhost', '127.0.0.1'],
    ['no address', ''],
  ])('%s is not set up (exact match only)', (_label, host) => {
    expect(resolveCopy(host)).toBeNull();
  });

  test('in the test browser (localhost) the app runs with the live values', () => {
    expect(environment.name).toBe('live');
  });
});

describe('what the page shows (#284)', () => {
  beforeEach(() => { document.body.innerHTML = '<div id="app">the app</div>'; });

  test('an unknown address shows the "not set up" page in Hebrew and English, and the app does not start', () => {
    expect(applyEnvironment(document, null)).toBe(false);
    const text = document.body.textContent;
    expect(text).toContain('not set up');
    expect(text).toContain('אינו מוגדר');
    expect(document.getElementById('app')).toBeNull();
  });

  test('the live copy starts with no banner', () => {
    expect(applyEnvironment(document, resolveCopy(LIVE_HOST))).toBe(true);
    expect(document.getElementById('sandbox-banner')).toBeNull();
    expect(document.getElementById('app')).not.toBeNull();
  });

  test('the practice copy starts with a SANDBOX banner in Hebrew and English', () => {
    const copy = { ...resolveCopy(LIVE_HOST), name: 'sandbox', sandbox: true };
    expect(applyEnvironment(document, copy)).toBe(true);
    const banner = document.getElementById('sandbox-banner');
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('SANDBOX');
    expect(banner.textContent).toContain('סביבת ניסוי');
    expect(document.getElementById('app')).not.toBeNull();
  });
});

describe('the live values are written only in the settings file (#284)', () => {
  const adminDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files = [];
  (function walk(d) {
    for (const name of readdirSync(d)) {
      if (['__tests__', 'node_modules', 'coverage'].includes(name)) continue;
      const f = join(d, name);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(js|html)$/.test(name) && f !== join(adminDir, 'environment.js') && name !== 'jest.config.js') files.push(f);
    }
  })(adminDir);

  test.each(LIVE_VALUES.map((v) => [v]))('%s appears in no other staff-app file', (value) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(value)).map((f) => f.slice(adminDir.length + 1));
    expect(offenders).toEqual([]);
  });
});
