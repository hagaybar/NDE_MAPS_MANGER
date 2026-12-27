import { test, expect } from '../fixtures/auth.fixture';

/**
 * #303: after a save in another screen, the Map Editor shows it without a page
 * reload, even while the public copy of the table is still the old one, and
 * its own save doesn't undo it. Needs a repo-root server (map-editor*.spec.ts).
 */
const HEAD = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
const row = (code: string, from: string, to: string, label: string) =>
  `TAU,תל אביב,Stacks,מאגר,${from},${to},${code},d,ד,0,${label},${label},,`;
const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="S1" data-map-object="shelf" x="10" y="10" width="40" height="40"/><rect id="S2" data-map-object="shelf" x="90" y="10" width="40" height="40"/></svg>';

for (const screen of ['CSV Editor', 'Errors', 'Location Editor'] as const) {
  test(`a save in ${screen} shows in the Map Editor at once and survives its next save`, async ({ page, loginAsAdmin }) => {
    const first = [HEAD, row('S1', '100', '199', 'one'), row('S2', '150', '299', 'two')].join('\n');
    const server = { csv: first, n: 1 };
    await page.route(/^https:\/\//, (r) => {
      const url = r.request().url();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers });
      if (url.endsWith('/api/csv') && r.request().method() === 'PUT') {
        const { csvContent, baseVersion } = r.request().postDataJSON();
        if (baseVersion && baseVersion !== `v${server.n}`) return r.fulfill({ status: 409, headers, json: { code: 'TABLE_CHANGED' } });
        server.csv = csvContent; server.n += 1;
        return r.fulfill({ headers, json: { success: true, tableVersion: `v${server.n}` } });
      }
      if (url.endsWith('/api/csv')) return r.fulfill({ headers: { ...headers, 'X-Table-Version': `v${server.n}` }, contentType: 'text/csv', body: server.csv });
      if (url.includes('mapping.csv')) return r.fulfill({ headers: { ...headers, ETag: '"v1"' }, contentType: 'text/csv', body: first });
      if (/floor_\d\.svg/.test(url)) return r.fulfill({ headers, contentType: 'image/svg+xml', body: FLOOR });
      return r.fulfill({ status: 200, headers, body: '' });
    });
    await loginAsAdmin();
    await page.goto('/admin/');

    if (screen === 'CSV Editor') {
      await page.click('#nav-csv');
      const label = page.locator('#csv-table input[value="one"]').first();
      await label.fill('one NEW');
      await label.dispatchEvent('change');
      await page.click('#btn-save');
    } else if (screen === 'Location Editor') {
      // #291: edit, delete and restore each reach the server.
      await page.click('#nav-location-editor');
      const find = () => page.fill('#location-search-input', '100');
      const found = page.locator('.location-row', { hasText: '100' });
      await find();
      await found.locator('.btn-edit').click();
      await page.locator('[data-testid="edit-form"] input[name="shelfLabel"]').fill('one NEW');
      await page.click('[data-testid="save-button"]');
      await expect.poll(() => server.csv).toContain('one NEW');
      await find();
      await found.locator('.btn-delete').click();
      await page.click('[data-testid="delete-button"]');
      await expect.poll(() => server.csv).not.toContain('one NEW');
      await page.click('#view-trash-btn');
      await page.click('[data-testid="restore-button"]');
    } else {
      await page.click('#nav-errors');
      await page.locator('.category-card').first().click();
      await page.locator('.overlap-goto-btn[data-row-index="0"]').first().click();
      await page.locator('[data-testid="edit-form"] input[name="shelfLabel"]').fill('one NEW');
      await page.locator('[data-testid="save-button"], [data-testid="save-btn"]').first().click();
    }
    await expect.poll(() => server.csv).toContain('one NEW');

    await page.click('#nav-map-editor');
    await page.locator('#map-canvas #S1').dispatchEvent('click');
    const panel = page.locator('#map-side-panel');
    await expect(panel).toContainText('one NEW');

    await panel.locator('[data-field="rangeEnd"]').first().fill('140');
    await panel.locator('[data-field="rangeEnd"]').first().dispatchEvent('change');
    await panel.locator('#panel-save').click();
    await expect.poll(() => server.csv).toContain('100,140,S1');
    expect(server.csv).toContain('one NEW');
  });
}
