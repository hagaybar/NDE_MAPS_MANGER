/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #303: the Map Editor loaded the table once per page and kept that copy. After
// a save in another screen it showed the old values, and its next save wrote
// the old table back over the newer one, without any message.
//
// These tests drive the real Map Editor against a small pretend server that
// keeps one table and its version, as the real one does. The editor binds its
// listeners once per page load, so the steps run in order on one page.
describe('Map Editor always works from the latest table (#303)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const line = (code, from, to, label) => `TAU,תל אביב,Stacks,מאגר,${from},${to},${code},d,ד,0,${label},${label},,`;
  const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="S1" data-map-object="shelf"/><rect id="S2" data-map-object="shelf"/></svg>';

  let server; // { csv, n, puts, hold, down }
  let initMapEditor;
  const version = () => `v${server.n}`;
  const savedElsewhere = (from, to) => { server.csv = server.csv.replace(from, to); server.n += 1; };

  async function flush() { for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 0)); }
  const click = async (el) => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); await flush(); };
  const shelf = (id) => document.querySelector(`#map-canvas #${id}`);
  const panel = () => document.getElementById('map-side-panel');
  const field = (name) => panel().querySelector(`[data-field="${name}"]`);
  async function type(name, value) {
    field(name).value = value;
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
    field(name).dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  }
  const save = () => click(panel().querySelector('#panel-save'));
  const undo = () => click(panel().querySelector('#panel-discard'));
  const toasts = () => document.body.textContent;
  const reopen = async () => { await initMapEditor(); await flush(); };

  beforeAll(async () => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = '<div id="toast-container"></div><main><div id="map-editor"></div></main>';
    server = { csv: [HEADERS, line('S1', '100', '199', 'one'), line('S2', '200', '299', 'two')].join('\n'), n: 1, puts: 0 };

    global.fetch = jest.fn(async (url, opts = {}) => {
      const u = String(url);
      const reply = (status, body, headers = {}) => ({
        ok: status < 400, status,
        headers: { get: (h) => headers[h.toLowerCase()] ?? null },
        text: async () => body, json: async () => JSON.parse(body),
      });
      if (opts.method === 'PUT') {
        server.puts += 1;
        const { csvContent, baseVersion } = JSON.parse(opts.body);
        if (server.hold) await server.hold;
        if (baseVersion !== undefined && baseVersion !== version()) return reply(409, JSON.stringify({ error: 'changed', code: 'TABLE_CHANGED' }));
        server.csv = csvContent; server.n += 1;
        return reply(200, JSON.stringify({ success: true, tableVersion: version() }));
      }
      if (u.endsWith('/api/csv')) {
        return server.down ? reply(500, '{}') : reply(200, server.csv, { 'x-table-version': version() });
      }
      // The public copy lags behind: right after a save it is still the old one.
      if (u.includes('mapping.csv')) {
        return server.down ? reply(503, '') : reply(200, server.publicCsv ?? server.csv, { etag: `W/"${server.publicVersion ?? version()}"` });
      }
      return reply(200, FLOOR, { etag: '"floor"' });
    });

    jest.unstable_mockModule('../app.js', () => ({
      getAuthHeaders: () => ({ Authorization: 'Bearer signed-in-token' }),
      getCurrentUsername: () => 'tester',
    }));
    jest.unstable_mockModule('../auth-guard.js', () => ({
      __esModule: true, default: {}, applyRoleBasedUI: () => {}, getPermittedRowIds: () => null,
    }));
    ({ initMapEditor } = await import('../components/map-editor.js'));
    // The shared setup empties the page before each test; keep ours.
  });

  test('one session, step by step', async () => {
    document.body.innerHTML = '<div id="toast-container"></div><main><div id="map-editor"></div></main>';
    await initMapEditor(); await flush();
    await click(shelf('S1'));
    expect(field('rangeEnd').value).toBe('199');

    // 1. Saved in another screen → shown on return, even while the public copy lags.
    server.publicCsv = server.csv; server.publicVersion = version();
    savedElsewhere('100,199', '100,150');
    await reopen();
    await click(shelf('S1'));
    expect(field('rangeEnd').value).toBe('150');

    // 2. Two saves in a row work, and the other screen's change survives them.
    await click(shelf('S2'));
    await type('rangeEnd', '290'); await save();
    await type('rangeEnd', '280'); await save();
    expect(server.csv).toContain('200,280,S2');
    expect(server.csv).toContain('100,150,S1');

    // 3. Unsaved changes are kept when leaving the screen and coming back.
    await type('rangeEnd', '270');
    await reopen();
    expect(field('rangeEnd').value).toBe('270');

    // 4. A save from an outdated table is refused, says so, and keeps the typed change.
    savedElsewhere('100,150', '100,140');
    await reopen();
    await save();
    expect(server.csv).toContain('100,140,S1');
    expect(server.csv).toContain('200,280,S2');
    expect(toasts()).toContain('mapEditor.tableChanged');
    expect(field('rangeEnd').value).toBe('270');

    // 5. "Undo my changes" then loads the latest table, and a new save works.
    await undo();
    await click(shelf('S1'));
    expect(field('rangeEnd').value).toBe('140');
    await click(shelf('S2'));
    await type('rangeEnd', '260'); await save();
    expect(server.csv).toContain('200,260,S2');
    expect(server.csv).toContain('100,140,S1');

    // 6. Pressing Save twice sends one save: the second must not be told the table changed.
    let release; server.hold = new Promise((r) => { release = r; });
    const before = server.puts;
    await type('rangeEnd', '255'); await save(); await save();
    release(); server.hold = null; await flush();
    expect(server.puts).toBe(before + 1);
    expect(server.csv).toContain('200,255,S2');
  });

  test('when the table could not be loaded, a save is not sent', async () => {
    jest.resetModules();
    document.body.innerHTML = '<div id="toast-container"></div><main><div id="map-editor"></div></main>';
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    ({ initMapEditor } = await import('../components/map-editor.js'));
    server.down = true;
    const before = server.puts;
    await initMapEditor(); await flush();
    await click(shelf('S1'));
    await click(panel().querySelector('#panel-empty-cta')); // "add an entry" on an empty shelf
    await type('rangeStart', '1'); await type('rangeEnd', '2'); await save();
    expect(server.puts).toBe(before);

    // Once the table can be read again, returning to the screen loads it.
    server.down = false;
    await undo(); await reopen();
    await click(shelf('S1'));
    expect(field('rangeEnd').value).toBe('140');
    quiet.mockRestore();
  });

  test('first opened right after a save in another screen: shows it although the public copy still lags', async () => {
    jest.resetModules();
    document.body.innerHTML = '<div id="toast-container"></div><main><div id="map-editor"></div></main>';
    ({ initMapEditor } = await import('../components/map-editor.js'));
    server.publicCsv = server.csv; server.publicVersion = version();
    savedElsewhere('100,140', '100,130');
    document.dispatchEvent(new CustomEvent('mapping-saved'));
    await initMapEditor(); await flush();
    await click(shelf('S1'));
    expect(field('rangeEnd').value).toBe('130');
  });
});
