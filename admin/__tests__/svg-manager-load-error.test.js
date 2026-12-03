/**
 * @jest-environment jsdom
 *
 * #43: when listing the map files fails (a 5xx from the API, or the request
 * blocked/failed in the browser), the Map Files view shows a readable message in
 * the current language instead of an empty grid or a raw English browser error,
 * and the next visit to the tab loads normally.
 */
import { jest } from '@jest/globals';
import { readFileSync } from 'fs';

const en = JSON.parse(readFileSync(new URL('../i18n/en.json', import.meta.url), 'utf8'));
const he = JSON.parse(readFileSync(new URL('../i18n/he.json', import.meta.url), 'utf8'));

let initSVGManager;
let i18n;
let listResponse;

beforeEach(async () => {
  jest.resetModules();
  document.body.innerHTML = '<div id="svg-manager"></div><div id="toast-container"></div>';
  global.fetch = jest.fn().mockImplementation(async (url, opts = {}) => {
    if (typeof url === 'string' && url.includes('/api/svg') && (!opts.method || opts.method === 'GET')) {
      return listResponse();
    }
    return { ok: true, json: () => Promise.resolve({ success: true }) };
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  ({ initSVGManager } = await import('../components/svg-manager.js'));
  i18n = (await import('../i18n.js?v=5')).default;
  i18n.translations = { he, en };
});

afterEach(() => console.error.mockRestore());

async function flush() { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); }
const gridText = () => document.getElementById('svg-grid').textContent;

const failures = {
  'a 502 from the API': () => ({ ok: false, status: 502, json: () => Promise.resolve({}) }),
  'a request the browser blocked': () => Promise.reject(new TypeError('Failed to fetch')),
};

for (const [locale, bundle] of [['he', he], ['en', en]]) {
  for (const [what, fail] of Object.entries(failures)) {
    test(`${locale}: ${what} shows the localized load-failed message, then the next visit loads`, async () => {
      expect(bundle.svg.loadFailed).toBeTruthy();
      i18n.locale = locale;

      listResponse = fail;
      initSVGManager();
      await flush();
      expect(gridText()).toContain(bundle.svg.loadFailed);
      expect(gridText()).not.toContain('Failed to fetch');
      expect(gridText()).not.toContain('HTTP error');

      listResponse = () => ({
        ok: true,
        json: () => Promise.resolve({ success: true, files: [
          { name: 'floor_1.svg', size: 100, lastModified: '2026-01-01T00:00:00.000Z' },
        ] }),
      });
      initSVGManager();
      await flush();
      expect(gridText()).toContain('floor_1.svg');
      expect(gridText()).not.toContain(bundle.svg.loadFailed);
    });
  }
}
