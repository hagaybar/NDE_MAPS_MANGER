/**
 * @jest-environment jsdom
 */
import { jest } from '@jest/globals';

// #314: one click on a row's trash button removed the row without a word.
describe('CSV Editor asks before deleting a row (#314)', () => {
  const HEADERS = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
  const ROWS = [
    'TAU,תל אביב,Stacks,מאגר,000,099,CB_0,d,ד,0,31 A,31 א,,',
    'TAU,תל אביב,Stacks,מאגר,100,199,CB_1,d,ד,2,31 B,31 ב,,',
    'TAU,תל אביב,Stacks,מאגר,200,299,CB_2,d,ד,2,$& C,,,',
  ];
  let initCSVEditor, i18n;

  beforeAll(async () => {
    jest.resetModules();
    global.fetch = jest.fn((url) => Promise.resolve({
      ok: true, status: 200,
      text: () => Promise.resolve(String(url).endsWith('mapping.csv')
        ? [HEADERS, ...ROWS].join('\n')
        : '<svg>' + [0, 1, 2].map((n) => `<rect id="CB_${n}" data-map-object="shelf"/>`).join('') + '</svg>'),
    }));
    jest.unstable_mockModule('../auth-guard.js', () => ({ __esModule: true, default: {}, isAdmin: () => true, applyRoleBasedUI: () => {} }));
    jest.unstable_mockModule('../app.js', () => ({ getAuthHeaders: () => ({}), getCurrentUsername: () => 'tester' }));
    jest.unstable_mockModule('../components/toast.js', () => ({ showToast: () => {} }));
    i18n = (await import('../i18n.js?v=5')).default;
    ({ initCSVEditor } = await import('../components/csv-editor.js'));
  });

  const answer = (yes) => { window.confirm = jest.fn(() => yes); };
  const codes = () => [...document.querySelectorAll('input[data-column="svgCode"]')].map((i) => i.value);
  const pressDelete = (n) => document.querySelectorAll('.btn-delete-row')[n].click();
  const unsaved = () => !document.dispatchEvent(new CustomEvent('leaving-screen', { cancelable: true }));

  beforeEach(async () => {
    answer(true);
    document.dispatchEvent(new CustomEvent('leaving-screen', { cancelable: true })); // drop the last test's changes
    i18n.setLocale('en');
    document.body.innerHTML = '<div id="csv-editor"></div>'; // the shared setup empties the page
    await initCSVEditor();
    expect(codes()).toEqual(['CB_0', 'CB_1', 'CB_2']);
    answer(true); // counts only what this test asks
  });

  test('the question names the row: shelf, floor and range', () => {
    answer(false);
    pressDelete(1);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    const question = window.confirm.mock.calls[0][0];
    expect(question).toContain('31 B');
    expect(question).toMatch(/Floor: \W*2/);
    expect(question).toMatch(/100\W+199/);
  });

  test('Cancel keeps the row and leaves nothing unsaved', () => {
    answer(false);
    pressDelete(1);
    expect(codes()).toEqual(['CB_0', 'CB_1', 'CB_2']);
    expect(unsaved()).toBe(false);
  });

  test('OK removes that row only', () => {
    pressDelete(1);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(codes()).toEqual(['CB_0', 'CB_2']);
  });

  test('in Hebrew the question is Hebrew, and the range is kept in reading order', () => {
    i18n.setLocale('he');
    answer(false);
    pressDelete(1);
    const question = window.confirm.mock.calls[0][0];
    expect(question).toContain('למחוק');
    expect(question).toContain('31 ב');
    expect(question).toContain('\u2066100 – 199\u2069'); // marked as left-to-right text
  });

  test('a label with special characters is shown as typed, and stands in when there is no Hebrew one', () => {
    i18n.setLocale('he');
    answer(false);
    pressDelete(2);
    expect(window.confirm.mock.calls[0][0]).toContain('$& C');
  });

  test('a row that is still empty goes without a question', () => {
    document.getElementById('btn-add-row').click();
    expect(codes()).toHaveLength(4);
    pressDelete(3);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(codes()).toEqual(['CB_0', 'CB_1', 'CB_2']);
  });
});
