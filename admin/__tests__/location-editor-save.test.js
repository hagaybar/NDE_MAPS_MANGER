/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #291: the Location Editor could not save. It read the sign-in from a place
// the app never stores it, sent to a server address that does not exist
// (`<api>/csv`), and sent raw CSV for add/edit. A save must go where the rest of the app saves: PUT
// <api>/api/csv, JSON { csvContent, username }, with the app's sign-in header.
//
// Code review of PR 293: now that saves reach the server, a change must be
// kept only after the server accepts it, a restore must not save the row
// twice, and "Restore all" must not lose rows to overlapping saves.
//
// The editor binds its document listeners once per page load. The save checks
// run in order on one table; the trash checks each open a fresh page (the
// shared test setup empties the page and the trash before every test).
describe('Location Editor saves (#291)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const LINES = [
    'TAU,תל אביב,Stacks,מאגר,000,099,CB_0,d0,ד0,0,,,,',
    'TAU,תל אביב,Other,אחר,100,199,CC_1,d1,ד1,1,,,,',
    'TAU,תל אביב,Stacks,מאגר,200,299,CD_2,d2,ד2,0,,,,',
    'TAU,תל אביב,Stacks,מאגר,300,399,CE_3,d3,ד3,0,,,,',
  ];
  const rowOf = (line) => Object.fromEntries(HEADERS.split(',').map((h, i) => [h, line.split(',')[i]]));

  let fetchSpy;
  let putReplies; // replies for the next PUTs; default success
  let environment;
  let collectionsShown;
  let toasts;
  let loadCall;
  let role; // the signed-in user's role
  let dialogChange; // what the user changes in the edit dialog
  let dialogOpen; // a promise that keeps the edit dialog open; null = saves at once
  let tableReply; // what the next loads of mapping.csv answer; null = LINES
  let initLocationEditor;

  const OK = () => ({ ok: true, status: 200, json: () => Promise.resolve({ success: true }) });
  const REFUSED = (msg, status = 422) => ({ ok: false, status, json: () => Promise.resolve({ error: msg }) });

  beforeAll(async () => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = '<div id="location-editor"></div><div id="search-box-container"></div>';
    putReplies = [];
    toasts = [];

    fetchSpy = jest.fn().mockImplementation((url, opts = {}) => {
      const u = String(url);
      if (opts.method === 'PUT') {
        // A short delay, so overlapping saves would really overlap.
        const reply = putReplies.length ? putReplies.shift() : OK();
        return new Promise((r) => setTimeout(() => r(reply), 5));
      }
      if (u.endsWith('mapping.csv')) {
        if (tableReply) return Promise.resolve(tableReply());
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(`${HEADERS}\n${LINES.join('\n')}`) });
      }
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('<svg></svg>'), json: () => Promise.resolve({}) });
    });
    global.fetch = fetchSpy;
    global.confirm = () => true;

    jest.unstable_mockModule('../auth-guard.js', () => ({
      __esModule: true, default: {}, isAdmin: () => role === 'admin',
      applyRoleBasedUI: () => document.querySelectorAll('[data-role-required="admin"]')
        .forEach((el) => { el.style.display = role === 'admin' ? '' : 'none'; }),
    }));
    jest.unstable_mockModule('../app.js', () => ({
      getAuthHeaders: () => ({ Authorization: 'Bearer signed-in-token' }),
      getCurrentUsername: () => 'tester',
      showToast: (message, type) => { toasts.push({ message, type }); },
    }));
    jest.unstable_mockModule('../components/delete-location-dialog.js', () => ({
      showDeleteLocationDialog: () => Promise.resolve({ confirmed: true }),
    }));
    jest.unstable_mockModule('../components/edit-location-dialog.js', () => ({
      setCollections: (c) => { collectionsShown = c; },
      showEditLocationDialog: async ({ row, onSave }) => {
        const updated = { ...row, ...dialogChange };
        if (dialogOpen) await dialogOpen;
        delete updated._index;
        await onSave(updated, false);
        return { success: true, row: updated };
      },
    }));

    ({ environment } = await import('../environment.js'));
    ({ initLocationEditor } = await import('../components/location-editor.js'));
    initLocationEditor();
    await flush();
    loadCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith('mapping.csv'));
  });

  beforeEach(() => { fetchSpy.mockClear(); toasts.length = 0; tableReply = null; role = 'admin'; dialogChange = { description: 'edited' }; dialogOpen = null; });

  async function flush(ms = 0) {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    if (ms) await new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  }

  function puts() { return fetchSpy.mock.calls.filter(([, o]) => o && o.method === 'PUT'); }

  function savedCsv([url, opts]) {
    expect(url).toBe(`${environment.apiEndpoint}/api/csv`);
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(opts.headers.Authorization).toBe('Bearer signed-in-token');
    const body = JSON.parse(opts.body);
    expect(body.username).toBe('tester');
    return body.csvContent;
  }

  const count = (text, s) => text.split(s).length - 1;
  const trashCount = () => JSON.parse(localStorage.getItem('primo_maps_trash') || '[]').length;

  function deleteRow(index, line) {
    document.dispatchEvent(new CustomEvent('locationDelete', { detail: { index, row: { ...rowOf(line), _index: index } } }));
  }

  test('loads a fresh copy of the shelf table, since a save rewrites the whole table', () => {
    expect(loadCall[1]).toEqual(expect.objectContaining({ cache: 'no-cache' }));
  });

  test('editing a location saves the table with the change, to the address the app uses', async () => {
    document.dispatchEvent(new CustomEvent('locationEdit', { detail: { index: 1, row: { ...rowOf(LINES[1]), _index: 1 } } }));
    await flush(20);
    expect(puts()).toHaveLength(1);
    const csv = savedCsv(puts()[0]);
    expect(csv).toContain('edited');
    expect(csv).toContain('CB_0');
    // The dialog's collection list comes from the table, in alphabetical order.
    expect(collectionsShown).toEqual([{ name: 'Other', nameHe: 'אחר' }, { name: 'Stacks', nameHe: 'מאגר' }]);
  });

  test("a refused delete shows the server's reason and changes nothing: the row stays, the trash stays empty", async () => {
    putReplies.push(REFUSED('shelf CB_9 is not on floor 0'));
    deleteRow(0, LINES[0]);
    await flush(20);
    expect(toasts).toEqual([{ message: 'shelf CB_9 is not on floor 0', type: 'error' }]);
    expect(trashCount()).toBe(0);

    // The next save must not carry the refused delete.
    fetchSpy.mockClear();
    document.dispatchEvent(new CustomEvent('locationEdit', { detail: { index: 2, row: { ...rowOf(LINES[2]), _index: 2 } } }));
    await flush(20);
    expect(puts()).toHaveLength(1);
    expect(savedCsv(puts()[0])).toContain('CB_0');
  });

  // #303: the Map Editor loads the table again when another screen saved it.
  test('only an accepted save is announced to the other screens', async () => {
    let announced = 0;
    const heard = () => { announced += 1; };
    document.addEventListener('mapping-saved', heard);
    const edit = () => document.dispatchEvent(new CustomEvent('locationEdit', { detail: { index: 3, row: { ...rowOf(LINES[3]), _index: 3 } } }));
    try {
      putReplies.push(REFUSED('not allowed', 403));
      edit();
      await flush(20);
      expect(puts()).toHaveLength(1);
      expect(announced).toBe(0);
      edit();
      await flush(20);
      expect(puts()).toHaveLength(2);
      expect(announced).toBe(1);
    } finally {
      document.removeEventListener('mapping-saved', heard);
    }
  });

  test('deleting a location saves the table without that row and moves it to the trash', async () => {
    deleteRow(0, LINES[0]);
    await flush(20);
    expect(puts()).toHaveLength(1);
    const csv = savedCsv(puts()[0]);
    expect(csv).not.toContain('CB_0');
    expect(csv).toContain('CC_1');
    expect(csv).toContain('edited'); // the earlier edit is kept
    expect(trashCount()).toBe(1);
  });

  // A fresh page: the editor re-renders and reloads the original table.
  async function freshPage() {
    document.body.innerHTML = '<div id="location-editor"></div>';
    initLocationEditor();
    await flush();
    document.getElementById('back-to-search-btn')?.click(); // the editor remembers the trash view
    await flush();
    fetchSpy.mockClear();
  }

  async function openTrash() {
    fetchSpy.mockClear();
    document.getElementById('view-trash-btn').click();
    await flush();
  }

  test('restoring from the trash saves the row back exactly once', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    await flush(20);
    expect(trashCount()).toBe(1);

    await openTrash();
    document.querySelector('[data-testid="restore-button"]').click();
    await flush(20);
    expect(puts()).toHaveLength(1);
    expect(count(savedCsv(puts()[0]), 'CB_0')).toBe(1);
    expect(trashCount()).toBe(0);
  });

  test('"Restore all" saves one after another and keeps every restored row, each once', async () => {
    await freshPage();
    deleteRow(0, LINES[0]); // table: CC_1, CD_2, CE_3
    await flush(20);
    deleteRow(2, LINES[3]); // table: CC_1, CD_2
    await flush(20);
    expect(trashCount()).toBe(2);

    await openTrash();
    document.querySelector('[data-testid="restore-all-button"]').click();
    await flush(60);
    const sent = puts().map(savedCsv);
    expect(sent).toHaveLength(2);
    const last = sent[sent.length - 1];
    expect(count(last, 'CB_0')).toBe(1);
    expect(count(last, 'CE_3')).toBe(1);
    expect(count(last, 'CC_1')).toBe(1);
    expect(count(last, 'CD_2')).toBe(1);
  });

  test('a failed restore puts the row back in the trash and says why', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    await flush(20);
    expect(trashCount()).toBe(1);

    await openTrash();
    putReplies.push(REFUSED('server busy', 500));
    document.querySelector('[data-testid="restore-button"]').click();
    await flush(20);
    expect(trashCount()).toBe(1);
    expect(toasts).toEqual([{ message: 'server busy', type: 'error' }]);
  });

  // --- Code review round 2 of PR 293 ---

  function editRow(index, line) {
    document.dispatchEvent(new CustomEvent('locationEdit', { detail: { index, row: { ...rowOf(line), _index: index } } }));
  }
  const lineWith = (csv, s) => csv.split('\n').find((l) => l.includes(s));
  const search = (query) => document.dispatchEvent(new CustomEvent('locationSearch', { detail: { query, criteria: 'all' } }));
  const served = (lines, lastModified) => () => ({
    ok: true, status: 200,
    headers: new Headers({ 'Last-Modified': lastModified }),
    text: () => Promise.resolve(`${HEADERS}\n${lines.join('\n')}`),
  });
  const SAVED_AT = (stamp) => ({
    ok: true, status: 200,
    json: () => Promise.resolve({ success: true, versionSaved: `versions/data/mapping_${stamp}_tester.csv` }),
  });

  test('restoring a row that is still in the table does not add it a second time', async () => {
    // Before #291 a delete never reached the server, but the row went to the trash.
    localStorage.setItem('primo_maps_trash', JSON.stringify([{
      id: 'trash_old', row: { ...rowOf(LINES[0]), _index: 0 }, originalIndex: 0,
      deletedAt: new Date().toISOString(), deletedBy: 'tester',
    }]));
    await freshPage();
    await openTrash();
    document.querySelector('[data-testid="restore-button"]').click();
    await flush(20);
    expect(puts()).toHaveLength(0);
    expect(trashCount()).toBe(0);
    expect(toasts).toEqual([{ message: 'המיקום הזה כבר נמצא בטבלה', type: 'info' }]);
  });

  test('when the table failed to load, adding saves nothing and says why', async () => {
    tableReply = () => ({ ok: false, status: 503, text: () => Promise.resolve('') });
    await freshPage();
    document.getElementById('add-location-btn').click();
    await flush(20);
    expect(puts()).toHaveLength(0);
    expect(toasts).toEqual([{ message: 'טבלת המדפים לא נטענה, ולכן דבר לא נשמר. יש לרענן את הדף ולנסות שוב.', type: 'error' }]);
  });

  test('when the table failed to load, a restore saves nothing and the row stays in the trash', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    await flush(20);
    tableReply = () => ({ ok: false, status: 503, text: () => Promise.resolve('') });
    await freshPage();
    await openTrash();
    document.querySelector('[data-testid="restore-button"]').click();
    await flush(20);
    expect(puts()).toHaveLength(0);
    expect(trashCount()).toBe(1);
  });

  test('an edit made while a delete is still being saved changes the right row', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    for (let i = 0; i < 10; i++) await Promise.resolve(); // the delete is confirmed and on its way
    expect(puts()).toHaveLength(1);
    editRow(2, LINES[2]);
    await flush(40);
    const last = savedCsv(puts()[1]);
    expect(lineWith(last, 'CD_2')).toContain('edited');
    expect(lineWith(last, 'CE_3')).toContain('d3');
  });

  test('a delete made while another delete is still being saved removes the right row', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    deleteRow(1, LINES[1]);
    await flush(40);
    const last = savedCsv(puts()[1]);
    expect(last).not.toContain('CC_1');
    expect(last).toContain('CD_2');
    expect(last).toContain('CE_3');
  });

  test('ticked rows stay ticked on the same locations after another row is deleted', async () => {
    await freshPage();
    search('TAU');
    const box = [...document.querySelectorAll('.row-checkbox')].find((b) => b.dataset.index === '2');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    deleteRow(0, LINES[0]);
    await flush(20);
    const ticked = [...document.querySelectorAll('.row-checkbox')].filter((b) => b.checked);
    expect(ticked).toHaveLength(1);
    document.querySelector('[data-testid="batch-delete-btn"]').click();
    await flush(20);
    const last = savedCsv(puts()[1]);
    expect(last).not.toContain('CD_2');
    expect(last).toContain('CE_3');
  });

  test('reopening the tab right after a save keeps the save when an older copy is served', async () => {
    await freshPage();
    putReplies.push(SAVED_AT('2026-12-23T10-00-05-500Z'));
    editRow(1, LINES[1]);
    await flush(20);

    tableReply = served(LINES, 'Wed, 23 Dec 2026 09:00:00 GMT');
    await freshPage();
    deleteRow(3, LINES[3]);
    await flush(20);
    expect(lineWith(savedCsv(puts()[0]), 'CC_1')).toContain('edited');
  });

  test("reopening the tab after a save takes a copy someone saved later", async () => {
    await freshPage();
    putReplies.push(SAVED_AT('2026-12-23T11-00-05-500Z'));
    editRow(1, LINES[1]);
    await flush(20);

    tableReply = served([LINES[0].replace('d0', 'theirs'), ...LINES.slice(1)], 'Wed, 23 Dec 2026 11:00:30 GMT');
    await freshPage();
    deleteRow(3, LINES[3]);
    await flush(20);
    expect(savedCsv(puts()[0])).toContain('theirs');
  });

  test('reopening the tab while a save is on its way does not lose it', async () => {
    await freshPage();
    editRow(1, LINES[1]);
    document.body.innerHTML = '<div id="location-editor"></div>';
    initLocationEditor();
    // The served table is read only after the save is finished.
    const order = [];
    const real = fetchSpy.getMockImplementation();
    fetchSpy.mockImplementation((u, o = {}) => {
      order.push(o.method === 'PUT' ? 'save' : 'load');
      return real(u, o);
    });
    fetchSpy.mock.calls.forEach(([, o]) => order.push(o && o.method === 'PUT' ? 'save' : 'load'));
    await flush(40);
    fetchSpy.mockImplementation(real);
    expect(order).toEqual(['save', 'load']);
  });

  test('an older copy is not taken either when a failed load came in between', async () => {
    await freshPage();
    putReplies.push(SAVED_AT('2026-12-23T12-00-05-500Z'));
    editRow(1, LINES[1]);
    await flush(20);
    tableReply = () => ({ ok: false, status: 503, text: () => Promise.resolve('') });
    await freshPage();

    tableReply = served(LINES, 'Wed, 23 Dec 2026 11:30:00 GMT');
    await freshPage();
    deleteRow(3, LINES[3]);
    await flush(20);
    expect(lineWith(savedCsv(puts()[0]), 'CC_1')).toContain('edited');
  });

  test('a search made while the table reloads shows the rows of the new table', async () => {
    await freshPage();
    tableReply = served([LINES[1], LINES[0]], 'Thu, 24 Dec 2026 10:00:00 GMT');
    document.body.innerHTML = '<div id="location-editor"></div>';
    initLocationEditor();
    search('CB_0'); // still the old table: CB_0 is row 0
    await flush(20);
    const box = document.querySelector('.row-checkbox');
    expect(box.dataset.index).toBe('1');
  });

  // --- Code review round 3 of PR 293 ---

  async function sendFirst(action) { // the save is on its way, not yet answered
    action();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(puts()).toHaveLength(1);
  }

  test('an edit opened while another save of the same row is on its way keeps both changes', async () => {
    await freshPage();
    dialogChange = { notes: 'first' };
    await sendFirst(() => editRow(1, LINES[1]));
    dialogChange = { description: 'second' };
    editRow(1, LINES[1]);
    await flush(40);
    const line = lineWith(savedCsv(puts()[1]), 'CC_1');
    expect(line).toContain('first');
    expect(line).toContain('second');
  });

  test('the trash keeps the row as it was when it left the table', async () => {
    await freshPage();
    dialogChange = { notes: 'first' };
    await sendFirst(() => editRow(1, LINES[1]));
    deleteRow(1, LINES[1]);
    await flush(40);
    expect(JSON.parse(localStorage.getItem('primo_maps_trash'))[0].row.notes).toBe('first');
  });

  test('a row being restored stays in the trash until its save is accepted', async () => {
    await freshPage();
    deleteRow(0, LINES[0]);
    await flush(20);
    await openTrash();
    await sendFirst(() => document.querySelector('[data-testid="restore-all-button"]').click());
    expect(trashCount()).toBe(1);
    await flush(20);
    expect(trashCount()).toBe(0);
  });

  test('an editor who ticks a row is not offered the administrators\' batch delete', async () => {
    role = 'editor';
    await freshPage();
    search('TAU');
    const box = document.querySelector('.row-checkbox');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    const button = document.querySelector('[data-testid="batch-delete-btn"]');
    expect(button.style.display).toBe('none');
    button.click();
    await flush(20);
    expect(puts()).toHaveLength(0);
  });

  test('a save refused for a bad shelf names the location, the shelf and the floor', async () => {
    await freshPage();
    putReplies.push({ ok: false, status: 422, json: () => Promise.resolve({
      error: 'Bundle invariant violation',
      errors: [
        { rowIndex: 2, svgCode: 'CD_2', floor: 0, type: 'shelf-not-found' },
        { rowIndex: 3, svgCode: 'CE_3', floor: '', type: 'invalid-floor' },
      ],
    }) });
    deleteRow(0, LINES[0]);
    await flush(20);
    // Row 2 of what was sent is CE_3 (300-399), since row 0 was removed.
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toContain('300 - 399');
    expect(toasts[0].message).toContain('CD_2');
    expect(toasts[0].message).not.toContain('Bundle');
  });

  test('a line break typed in the notes is saved as a space, one line per location', async () => {
    await freshPage();
    dialogChange = { notes: 'line one\nline two' };
    editRow(1, LINES[1]);
    await flush(20);
    const csv = savedCsv(puts()[0]);
    expect(lineWith(csv, 'CC_1')).toContain('line one line two');
    expect(csv.split('\n')).toHaveLength(5);
  });

  test('an edit opened before the table reloads can still be saved', async () => {
    await freshPage();
    let save;
    dialogOpen = new Promise((r) => { save = r; });
    editRow(1, LINES[1]);
    await freshPage();
    save();
    await flush(20);
    expect(puts()).toHaveLength(1);
    expect(lineWith(savedCsv(puts()[0]), 'CC_1')).toContain('edited');
  });
});
