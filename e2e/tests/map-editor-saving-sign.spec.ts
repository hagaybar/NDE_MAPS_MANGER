import { test, expect } from '../fixtures/auth.fixture';

/**
 * #302: pressing Save in the Map Editor shows "Saving…" at once and locks the
 * panel until the server answers. Needs a repo-root server (map-editor*.spec.ts).
 */
const TABLE = [
  'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe',
  'TAU,תל אביב,Stacks,מאגר,100,199,S1,d,ד,0,one,one,,',
].join('\n');
const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="S1" data-map-object="shelf" x="10" y="10" width="40" height="40"/></svg>';

for (const status of [200, 500]) {
  test(`the "Saving…" sign shows during a save and clears when the server answers ${status}`, async ({ page, loginAsAdmin }, info) => {
    let answer = () => {};
    const held = new Promise<void>((r) => { answer = r; });
    await page.route(/^https:\/\//, async (r) => {
      const url = r.request().url();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      if (r.request().method() === 'PUT') { await held; return r.fulfill({ status, headers, json: { success: true, tableVersion: 'v2' } }); }
      if (url.endsWith('/api/csv') || url.includes('mapping.csv')) return r.fulfill({ headers, contentType: 'text/csv', body: TABLE });
      if (/floor_\d\.svg/.test(url)) return r.fulfill({ headers, contentType: 'image/svg+xml', body: FLOOR });
      return r.fulfill({ status: 200, headers, body: '' });
    });
    const locale = info.project.name.slice(0, 2);
    await page.addInitScript((l) => window.localStorage.setItem('locale', l), locale);
    await loginAsAdmin();
    await page.goto('/admin/');
    await page.click('#nav-map-editor');
    await page.locator('#map-canvas #S1').dispatchEvent('click');
    const panel = page.locator('#map-side-panel');
    const to = panel.locator('[data-field="rangeEnd"]');
    const save = panel.locator('#panel-save');
    await to.fill('150');
    const idleText = await save.textContent();
    await save.click();

    const saving = locale === 'he' ? 'שומר...' : 'Saving...';
    await expect(save).toHaveText(saving);
    await expect(save).toBeDisabled();
    await expect(to).toBeDisabled();
    await expect(page.locator('#map-save-status')).toHaveText(saving);
    await expect(save.locator('.map-panel__spinner')).toBeVisible();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/saving-${info.project.name}-${status}.png` });

    answer();
    await expect(save).toHaveText(idleText!);
    await expect(to).toBeEnabled();
    await expect(to).toHaveValue('150');
    await expect(page.locator('#map-save-status')).toBeEmpty();
    if (status === 500) await expect(save).toBeFocused();
  });
}
