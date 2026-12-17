/**
 * @jest-environment node
 *
 * Issue #242: the row check's "start is after end" error (E002) uses the same
 * call-number ordering as the overlap check (compareCallNumbers), so the two
 * never disagree about which way round a range is.
 */
import { validateDataset } from '../services/csv-validation.js';
import { compareCallNumbers } from '../services/data-model.js';

function row(overrides = {}) {
  return {
    libraryName: 'TAU', libraryNameHe: 'תל אביב',
    collectionName: 'Stacks', collectionNameHe: 'מאגר',
    rangeStart: '000', rangeEnd: '099',
    svgCode: 'CB_0', description: 'd', descriptionHe: 'ד',
    floor: '0', shelfLabel: '', shelfLabelHe: '', notes: '', notesHe: '',
    ...overrides,
  };
}
const SHELVES = { 0: new Set(['CB_0']), 1: new Set(), 2: new Set() };

function hasStartAfterEnd(start, end) {
  const res = validateDataset([row({ rangeStart: start, rangeEnd: end })], SHELVES);
  const problems = res.problemsByRow.get(0);
  return !!problems && problems.errors.some(e => e.code === 'E002');
}

describe('row check uses one ordering (#242)', () => {
  test('323.67(73)–323.67(6761) is reported as start after end, since (6761) comes before (73)', () => {
    expect(hasStartAfterEnd('323.67(73)', '323.67(6761)')).toBe(true);
  });

  test('90–100 is not reported as start after end', () => {
    expect(hasStartAfterEnd('90', '100')).toBe(false);
  });

  test.each([
    ['323.67(73)', '323.67(6761)'],
    ['323.67(6761)', '323.67(73)'],
    ['90', '100'],
    ['100', '90'],
    ['396.04', '396(44)'],
    ['396(44)', '396.04'],
    ['500', '100'],
    ['100', '500'],
    ['471.7', '471.7'],
  ])('%s–%s: "start after end" agrees with the overlap ordering', (start, end) => {
    expect(hasStartAfterEnd(start, end)).toBe(compareCallNumbers(start, end) > 0);
  });
});
