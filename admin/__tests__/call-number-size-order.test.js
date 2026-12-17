/**
 * Issue #241: call numbers are ordered by size, using the Primo add-on's rule
 * (pad the whole-number part to three digits, then compare). The three copies
 * of the ordering rule (two in the admin app, one on the server) are run over
 * one table of pairs so they cannot drift apart.
 */
import { compareCallNumbers as rangeFilterCompare } from '../utils/range-filter.js';
import { compareCallNumbers as dataModelCompare } from '../services/data-model.js';
import { compareCallNumbers as lambdaCompare, doCallNumberRangesOverlap } from '../../lambda/range-validation.mjs';

const COPIES = [
  ['admin range filter', rangeFilterCompare],
  ['admin data model', dataModelCompare],
  ['server', lambdaCompare],
];

// [a, b, expected sign]
const PAIRS = [
  // ordered by size, whatever the number of digits
  ['90', '100', -1],
  ['9', '100', -1],
  ['100', '20', 1],
  ['30.158', '300', -1],
  ['99.5', '100', -1],
  ['090', '90', 0],
  ['5', '005', 0],
  // the earlier decided cases (#100) are unchanged
  ['396(44)', '396.04', -1],
  ['323.67(6761)', '323.67(73)', -1],
  ['320(044)', '320(44)', -1],
  ['913', '913(32)', -1],
  ['ML5', 'ML113', -1],
  ['471', 'ML5', -1],
  ['471.7', '471.7', 0],
];

describe.each(COPIES)('%s orders call numbers by size (#241)', (_name, compare) => {
  test.each(PAIRS)('%s vs %s', (a, b, expected) => {
    expect(Math.sign(compare(a, b))).toBe(expected);
    expect(Math.sign(compare(b, a))).toBe(-expected || 0);
  });
});

describe('server overlap check uses size order (#241)', () => {
  test('90–100 overlaps 95–96', () => {
    expect(doCallNumberRangesOverlap({ start: '90', end: '100' }, { start: '95', end: '96' })).toBe(true);
  });
  test('80–200 overlaps 150–160', () => {
    expect(doCallNumberRangesOverlap({ start: '80', end: '200' }, { start: '150', end: '160' })).toBe(true);
  });
  test('90–95 does not overlap 800–900', () => {
    expect(doCallNumberRangesOverlap({ start: '90', end: '95' }, { start: '800', end: '900' })).toBe(false);
  });
});
