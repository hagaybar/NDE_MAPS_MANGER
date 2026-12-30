/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #302: a Map Editor save takes seconds, and Save looked as if it had never been
// pressed. Drives the real editor against a pretend server that holds its answer.
describe('Map Editor shows that a save is running (#302)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const line = (code, from, to) => `TAU,תל אביב,Stacks,מאגר,${from},${to},${code},d,ד,0,${code},${code},,`;
  const FLOOR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="S1" data-map-object="shelf"/><rect id="S2" data-map-object="shelf"/></svg>';

  let answer; // ends the save that is on its way
  let csv;

  async function flush() { for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 0)); }
  const click = async (el) => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); await flush(); };
  const panel = () => document.getElementById('map-side-panel');
  const saveButton = () => panel().querySelector('#panel-save');
  const field = (name) => panel().querySelector(`[data-field="${name}"]`);
  const controls = () => [...panel().querySelectorAll('button, input, select')];
  const announced = () => [...document.querySelectorAll('#map-editor [role="status"]')].map((e) => e.textContent.trim()).join('');
  const type = async (name, value) => {
    field(name).value = value;
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  };

  beforeEach(async () => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = '<div id="toast-container"></div><main><div id="map-editor"></div></main>';
    csv = [HEADERS, line('S1', '100', '199'), line('S2', '200', '299')].join('\n');
    global.fetch = jest.fn((url, opts = {}) => {
      const reply = (status, body) => ({
        ok: status < 400, status, headers: { get: () => null },
        text: async () => body, json: async () => JSON.parse(body),
      });
      if (opts.method === 'PUT') {
        return new Promise((resolve) => {
          answer = async (status) => {
            if (status === 200) csv = JSON.parse(opts.body).csvContent;
            resolve(reply(status, '{"success":true,"tableVersion":"v2"}'));
            await flush();
          };
        });
      }
      const u = String(url);
      return Promise.resolve(reply(200, /csv/.test(u) ? csv : FLOOR));
    });
    jest.unstable_mockModule('../app.js', () => ({ getAuthHeaders: () => ({}), getCurrentUsername: () => 'tester' }));
    jest.unstable_mockModule('../auth-guard.js', () => ({
      __esModule: true, default: {}, applyRoleBasedUI: () => {}, getPermittedRowIds: () => null,
    }));
    const { initMapEditor } = await import('../components/map-editor.js');
    await initMapEditor(); await flush();
    await click(document.querySelector('#map-canvas #S1'));
    await type('rangeEnd', '150');
    expect(saveButton().disabled).toBe(false);
    await click(saveButton());
  });

  test('the sign shows at once, is announced, and everything in the panel is locked', () => {
    expect(saveButton().textContent).toContain('editDialog.saving');
    expect(saveButton().querySelector('.map-panel__spinner')).not.toBeNull();
    expect(saveButton().getAttribute('aria-busy')).toBe('true');
    expect(announced()).toBe('editDialog.saving');
    expect(controls().every((c) => c.disabled)).toBe(true);
  });

  test('another shelf opened during the save is locked too', async () => {
    await click(document.querySelector('#map-canvas #S2'));
    expect(field('rangeEnd').value).toBe('299');
    expect(saveButton().textContent).toContain('editDialog.saving');
    expect(controls().every((c) => c.disabled)).toBe(true);
    await answer(200);
    expect(field('rangeEnd').disabled).toBe(false);
  });

  test('Escape during the save neither asks nor drops the change', async () => {
    const ask = jest.spyOn(window, 'confirm').mockReturnValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ask).not.toHaveBeenCalled();
    expect(field('rangeEnd').value).toBe('150');
    ask.mockRestore();
  });

  test('the sign clears after a save that worked', async () => {
    await answer(200);
    expect(csv).toContain('100,150,S1');
    expect(saveButton().textContent).toBe('mapEditor.save');
    expect(announced()).toBe('');
    expect(field('rangeEnd').disabled).toBe(false);
  });

  test.each([409, 500])('the sign clears after a refused or failed save (%i), the change stays and Save works again', async (status) => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    await answer(status);
    expect(saveButton().textContent).toBe('mapEditor.save');
    expect(announced()).toBe('');
    expect(field('rangeEnd').value).toBe('150');
    expect(field('rangeEnd').disabled).toBe(false);
    expect(saveButton().disabled).toBe(false);
    await click(saveButton());
    await answer(200);
    expect(csv).toContain('100,150,S1');
    quiet.mockRestore();
  });
});
