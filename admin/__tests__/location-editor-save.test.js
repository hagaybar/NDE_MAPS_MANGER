/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #291: the Location Editor could not save. It read the sign-in from a place
// the app never stores it, sent to a server address that does not exist
// (`<api>/csv`), sent raw CSV for add/edit, and add/edit called a helper that
// was never written. A save must go where the rest of the app saves: PUT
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
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(`${HEADERS}\n${LINES.join('\n')}`) });
      }
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('<svg></svg>'), json: () => Promise.resolve({}) });
    });
    global.fetch = fetchSpy;
    global.confirm = () => true;

    jest.unstable_mockModule('../auth-guard.js', () => ({
      __esModule: true, default: {}, isAdmin: () => true, applyRoleBasedUI: () => {},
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
        const updated = { ...row, description: 'edited' };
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

  beforeEach(() => { fetchSpy.mockClear(); toasts.length = 0; });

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
    // The dialog's collection list comes from the table (the helper was missing).
    expect(collectionsShown).toEqual([{ name: 'Stacks', nameHe: 'מאגר' }, { name: 'Other', nameHe: 'אחר' }]);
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
});
