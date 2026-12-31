import { test, expect } from '../fixtures/auth.fixture';

/** #314: the trash button of a CSV Editor row asks before it deletes, naming the row. */
const TABLE = [
  'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe',
  'TAU,תל אביב,Stacks,מאגר,100,199,S1,d,ד,0,31 A,31 א,,',
  'TAU,תל אביב,Stacks,מאגר,200,299,S2,d,ד,0,31 B,31 ב,,',
].join('\n');
const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="S1" data-map-object="shelf" x="10" y="10" width="40" height="40"/><rect id="S2" data-map-object="shelf" x="90" y="10" width="40" height="40"/></svg>';

test('deleting a row asks first; Cancel keeps it, OK removes only that row', async ({ page, loginAsAdmin }, info) => {
  await page.route(/^https:\/\//, (r) => {
    const url = r.request().url();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (url.endsWith('/api/csv') || url.includes('mapping.csv')) return r.fulfill({ headers, contentType: 'text/csv', body: TABLE });
    if (/floor_\d\.svg/.test(url)) return r.fulfill({ headers, contentType: 'image/svg+xml', body: FLOOR });
    return r.fulfill({ status: 200, headers, body: '' });
  });
  const locale = info.project.name.slice(0, 2);
  await page.addInitScript((l) => window.localStorage.setItem('locale', l), locale);
  await loginAsAdmin();
  await page.goto('/');
  await page.click('#nav-csv');
  const codes = page.locator('#csv-table input[data-column="svgCode"]');
  await expect(codes).toHaveCount(2);

  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  const trash = page.locator('.btn-delete-row').nth(1);

  await trash.click();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain(locale === 'he' ? 'למחוק את השורה הזו?' : 'Delete this row?');
  expect(asked[0]).toContain(locale === 'he' ? '31 ב' : '31 B');
  expect(asked[0]).toContain('200 – 299');
  await expect(codes).toHaveCount(2);
  await expect(page.locator('#btn-save')).toBeDisabled();

  answer = true;
  await trash.click();
  expect(asked).toHaveLength(2);
  await expect(codes).toHaveCount(1);
  await expect(codes.first()).toHaveValue('S1');
  await expect(page.locator('#btn-save')).toBeEnabled();
});
