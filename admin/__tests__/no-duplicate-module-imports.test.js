/**
 * Regression guard for issue #24.
 *
 * Scans the admin source tree and fails if any file imports
 * `svg-parser.js` or `data-model.js` with a `?v=N` query-string
 * suffix. Different URLs are different ES-module singletons; if
 * these two foundational modules ever get imported under multiple
 * URLs again, validateRow / preloadAllFloors stop sharing cache
 * state and E006 detection becomes unreliable. The first time the
 * orphan panel opens shows the empty state even when orphans
 * exist. See docs/audits/2026-05-12-orphan-panel-audit.md.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['__tests__', 'node_modules', 'coverage']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && full.endsWith('.js')) out.push(full);
  }
  return out;
}

describe('module-import hygiene', () => {
  test('no ?v=N suffix on svg-parser.js or data-model.js imports', () => {
    const files = walk(ADMIN_ROOT);
    const offenders = [];
    const re = /from\s+['"][^'"]*\/(svg-parser|data-model)\.js\?v=\d+['"]/g;
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      const matches = src.match(re);
      if (matches) {
        offenders.push({
          file: path.relative(ADMIN_ROOT, f),
          matches,
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * Issue #27: a browser runs a module once per full address (path + ?v=N).
 * If one file is loaded under two addresses it runs twice: app.js under three
 * addresses ran the whole app's startup three times. Every admin module must
 * be loaded under exactly one address, counting static imports, dynamic
 * import() calls and the <script src> tags in the HTML pages.
 */
describe('one address per module (#27)', () => {
  function walkAll(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkAll(full, out);
      else if (entry.isFile() && /\.(js|html)$/.test(full)) out.push(full);
    }
    return out;
  }

  test('every admin module is loaded under exactly one address', () => {
    const SPEC = /(?:\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bimport\s*\(\s*|\bsrc\s*=\s*)['"]([^'"]+\.js(?:\?[^'"]*)?)['"]/g;
    const addresses = {}; // resolved file -> { query: [importing files] }
    for (const f of walkAll(ADMIN_ROOT)) {
      const src = fs.readFileSync(f, 'utf8');
      let m;
      while ((m = SPEC.exec(src))) {
        const spec = m[1];
        if (/^[a-z]+:\/\//i.test(spec)) continue; // CDN scripts
        const [p, query = ''] = spec.split('?');
        const target = path.relative(ADMIN_ROOT, path.resolve(path.dirname(f), p));
        ((addresses[target] ??= {})[query] ??= []).push(path.relative(ADMIN_ROOT, f));
      }
    }
    const loadedTwice = Object.entries(addresses)
      .filter(([, byQuery]) => Object.keys(byQuery).length > 1)
      .map(([file, byQuery]) => ({ file, addresses: byQuery }));
    expect(loadedTwice).toEqual([]);
  });
});
