/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #305: unsaved changes in the CSV Editor were lost, without a word, when
// another screen was opened. Whoever is about to leave sends `leaving-screen`;
// a cancelled event means "stay". Closing or reloading the page goes through
// the browser's own `beforeunload`.
describe('CSV Editor: unsaved changes are not lost without asking (#305)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const ROW = 'TAU,תל אביב,Stacks,מאגר,000,099,CB_0,d,ד,0,one,אחת,,';
  let initCSVEditor, i18n, putReply;

  beforeAll(async () => {
    jest.resetModules();
    global.fetch = jest.fn((url, opts = {}) => {
      const u = String(url);
      if (opts.method === 'PUT') return putReply();
      if (u.endsWith('mapping.csv')) return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(`${HEADERS}\n${ROW}`) });
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('<svg><rect id="CB_0" data-map-object="shelf"/></svg>') });
    });
    jest.unstable_mockModule('../auth-guard.js', () => ({ __esModule: true, default: {}, isAdmin: () => true, applyRoleBasedUI: () => {} }));
    jest.unstable_mockModule('../app.js', () => ({ getAuthHeaders: () => ({}), getCurrentUsername: () => 'tester' }));
    jest.unstable_mockModule('../components/toast.js', () => ({ showToast: () => {} }));
    i18n = (await import('../i18n.js?v=5')).default;
    ({ initCSVEditor } = await import('../components/csv-editor.js'));
  });

  beforeEach(async () => {
    window.confirm = jest.fn(() => true);
    document.dispatchEvent(new CustomEvent('leaving-screen', { cancelable: true })); // drop the last test's changes
    window.confirm = jest.fn(() => false); // "stay"
    putReply = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true }) });
    i18n.setLocale('en');
    document.body.innerHTML = '<div id="csv-editor"></div>'; // the shared setup empties the page
    await initCSVEditor();
  });

  const typeLabel = (value) => {
    const input = document.querySelector('input[data-column="shelfLabel"]');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const mayLeave = () => document.dispatchEvent(new CustomEvent('leaving-screen', { cancelable: true }));
  const mayClosePage = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const settle = () => new Promise((r) => setTimeout(r, 0));

  test('with nothing changed, nothing is asked', () => {
    expect(mayLeave()).toBe(true);
    expect(mayClosePage()).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  test('staying keeps the changes, and the next try asks again', () => {
    typeLabel('one NEW');
    expect(mayLeave()).toBe(false);
    expect(document.querySelector('input[data-column="shelfLabel"]').value).toBe('one NEW');
    expect(mayLeave()).toBe(false);
    expect(window.confirm).toHaveBeenCalledTimes(2);
  });

  test('leaving drops the changes, so nothing is asked afterwards', () => {
    typeLabel('one NEW');
    window.confirm = jest.fn(() => true);
    expect(mayLeave()).toBe(true);
    expect(mayLeave()).toBe(true);
    expect(mayClosePage()).toBe(true);
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  test('closing or reloading the page asks while a change is unsaved', () => {
    typeLabel('one NEW');
    expect(mayClosePage()).toBe(false);
  });

  test('after an accepted save nothing is asked; after a refused one it is', async () => {
    typeLabel('one NEW');
    putReply = () => Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve({ error: 'no' }) });
    document.getElementById('btn-save').click();
    await settle();
    expect(mayLeave()).toBe(false);
    putReply = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true }) });
    document.getElementById('btn-save').click();
    await settle();
    expect(mayLeave()).toBe(true);
  });

  test('a change made while a save is on its way still counts as unsaved', async () => {
    let answer;
    putReply = () => new Promise((r) => { answer = r; });
    typeLabel('one NEW');
    document.getElementById('btn-save').click();
    typeLabel('one NEWER');
    answer({ ok: true, status: 200, json: () => Promise.resolve({ success: true }) });
    await settle();
    expect(mayLeave()).toBe(false);
    expect(document.getElementById('btn-save').disabled).toBe(false);
  });

  test('the question is asked in the language of the screen', () => {
    typeLabel('one NEW');
    const asked = ['en', 'he'].map((locale) => {
      i18n.setLocale(locale);
      mayLeave();
      return window.confirm.mock.lastCall?.[0] || '';
    });
    expect(asked[0]).toMatch(/not saved/);
    expect(asked[1]).toMatch(/לא נשמרו/);
  });
});
