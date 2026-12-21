/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #291: the Location Editor could not save. It read the sign-in from a place
// the app never stores it, sent to a server address that does not exist
// (`<api>/csv`) and, for add/edit, sent raw CSV the server does not accept.
// A save must go where the rest of the app saves: PUT <api>/api/csv, JSON
// { csvContent, username }, with the app's sign-in header.
describe('Location Editor saves (#291)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const ROW0 = 'TAU,תל אביב,Stacks,מאגר,000,099,CB_0,d0,ד0,0,,,,';
  const ROW1 = 'TAU,תל אביב,Other,אחר,100,199,CC_1,d1,ד1,1,,,,';

  let fetchSpy;
  let putReply;
  let environment;
  let collectionsShown;

  // Loaded once: the editor binds its document listeners once per page load,
  // so the checks run in order on one page (edit, delete, refused save).
  beforeAll(async () => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = '<div id="location-editor"></div><div id="search-box-container"></div>';
    putReply = { ok: true, status: 200, json: () => Promise.resolve({ success: true }), text: () => Promise.resolve('{"success":true}') };

    fetchSpy = jest.fn().mockImplementation((url, opts = {}) => {
      const u = String(url);
      if (opts.method === 'PUT') return Promise.resolve(putReply);
      if (u.endsWith('mapping.csv')) {
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(`${HEADERS}\n${ROW0}\n${ROW1}`) });
      }
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('<svg></svg>'), json: () => Promise.resolve({}) });
    });
    global.fetch = fetchSpy;

    jest.unstable_mockModule('../auth-guard.js', () => ({
      __esModule: true, default: {}, isAdmin: () => true, applyRoleBasedUI: () => {},
    }));
    jest.unstable_mockModule('../app.js', () => ({
      getAuthHeaders: () => ({ Authorization: 'Bearer signed-in-token' }),
      getCurrentUsername: () => 'tester',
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
    const { initLocationEditor } = await import('../components/location-editor.js');
    initLocationEditor();
    await flush();
    loadCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith('mapping.csv'));
  });

  let loadCall;

  async function flush() { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); }

  function puts() { return fetchSpy.mock.calls.filter(([, o]) => o && o.method === 'PUT'); }

  beforeEach(() => { fetchSpy.mockClear(); });

  function expectSaveShape([url, opts]) {
    expect(url).toBe(`${environment.apiEndpoint}/api/csv`);
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(opts.headers.Authorization).toBe('Bearer signed-in-token');
    const body = JSON.parse(opts.body);
    expect(body.username).toBe('tester');
    return body.csvContent;
  }

  test('loads a fresh copy of the shelf table, since a save rewrites the whole table', () => {
    expect(loadCall[1]).toEqual(expect.objectContaining({ cache: 'no-cache' }));
  });

  test('editing a location saves the table with the change, to the address the app uses', async () => {
    document.dispatchEvent(new CustomEvent('locationEdit', { detail: { index: 1, row: { ...Object.fromEntries(HEADERS.split(',').map((h, i) => [h, ROW1.split(',')[i]])), _index: 1 } } }));
    await flush();
    expect(puts()).toHaveLength(1);
    const csv = expectSaveShape(puts()[0]);
    expect(csv).toContain('edited');
    expect(csv).toContain('CB_0');
    // The dialog's collection list comes from the table (the helper was missing).
    expect(collectionsShown).toEqual([{ name: 'Stacks', nameHe: 'מאגר' }, { name: 'Other', nameHe: 'אחר' }]);
  });

  test('deleting a location saves the table without that row, to the address the app uses', async () => {
    document.dispatchEvent(new CustomEvent('locationDelete', { detail: { index: 0, row: { svgCode: 'CB_0', rangeStart: '000', rangeEnd: '099' } } }));
    await flush();
    expect(puts()).toHaveLength(1);
    const csv = expectSaveShape(puts()[0]);
    expect(csv).not.toContain('CB_0');
    expect(csv).toContain('CC_1');
    expect(csv).toContain('edited'); // the earlier edit is kept
  });

  test("a refused save shows the server's reason", async () => {
    putReply = { ok: false, status: 422, json: () => Promise.resolve({ error: 'shelf CB_9 is not on floor 0' }), text: () => Promise.resolve('{"error":"shelf CB_9 is not on floor 0"}') };
    const errors = [];
    document.addEventListener('locationError', (e) => errors.push(e.detail.message));
    document.dispatchEvent(new CustomEvent('locationDelete', { detail: { index: 0, row: { svgCode: 'CC_1' } } }));
    await flush();
    expect(errors).toEqual(['shelf CB_9 is not on floor 0']);
  });
});
