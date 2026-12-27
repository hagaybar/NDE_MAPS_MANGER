/**
 * Tests for putCsv Lambda — bundle-invariant check (flag-gated).
 *
 * Verifies that the validation step inserted before the S3 write:
 *  - Rejects 422 when BUNDLE_INVARIANT_ENABLED=true and a CSV row references
 *    an svgCode missing from the floor's SVG shelf set.
 *  - Logs but proceeds (200) when BUNDLE_INVARIANT_ENABLED is off.
 *  - Accepts a valid CSV when the flag is on.
 */

import { jest } from '@jest/globals';
import { mockClient } from 'aws-sdk-client-mock';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { Readable } from 'stream';
import { sdkStreamMixin } from '@smithy/util-stream';
import { _clearCache } from '../shared/fetch-floor-svgs.mjs';

// Mock auth modules before importing handler — same shape as other Lambda tests.
jest.unstable_mockModule('../auth-middleware.mjs', () => ({
  validateToken: jest.fn().mockResolvedValue({
    isValid: true,
    user: { username: 'test-admin', role: 'admin', email: 'admin@example.com' },
  }),
  createAuthResponse: jest.fn((statusCode, body) => ({
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'PUT, OPTIONS',
    },
    body: JSON.stringify(body),
  })),
}));

jest.unstable_mockModule('../role-auth.mjs', () => ({
  checkPermission: jest.fn().mockReturnValue({
    allowed: true,
    reason: 'Operation authorized',
  }),
}));

const s3Mock = mockClient(S3Client);
const cfMock = mockClient(CloudFrontClient);

function streamFromString(s) {
  const stream = Readable.from([Buffer.from(s)]);
  return { Body: stream, ETag: `"${Date.now()}-${Math.random()}"` };
}

function transformableStream(content) {
  const stream = new Readable();
  stream.push(content);
  stream.push(null);
  return sdkStreamMixin(stream);
}

function makeEvent(csvBody, token = 'admin-token') {
  return {
    httpMethod: 'PUT',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ csvContent: csvBody }),
  };
}

const HEADER_LINE =
  'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';

let handler;

beforeAll(async () => {
  ({ handler } = await import('../putCsv.mjs'));
});

beforeEach(() => {
  s3Mock.reset();
  cfMock.reset();
  _clearCache();
  jest.clearAllMocks();
  delete process.env.BUNDLE_INVARIANT_ENABLED;

  // Floor SVG GETs — used by fetchFloorSvgs. floor_0 has shelf CB_0; others are empty.
  s3Mock
    .on(GetObjectCommand, { Key: 'maps/floor_0.svg' })
    .resolves(streamFromString('<svg><rect id="CB_0" data-map-object="shelf"/></svg>'));
  s3Mock
    .on(GetObjectCommand, { Key: 'maps/floor_1.svg' })
    .resolves(streamFromString('<svg></svg>'));
  s3Mock
    .on(GetObjectCommand, { Key: 'maps/floor_2.svg' })
    .resolves(streamFromString('<svg></svg>'));

  // GET of the current data/mapping.csv (for version-save). Use the
  // sdk-stream-mixin variant because that handler calls transformToString().
  s3Mock
    .on(GetObjectCommand, { Key: 'data/mapping.csv' })
    .resolves({ Body: transformableStream(`${HEADER_LINE}\n`) });

  // Write paths and bookkeeping commands all succeed.
  s3Mock.on(PutObjectCommand).resolves({});
  s3Mock.on(ListObjectsV2Command).resolves({ Contents: [] });
  s3Mock.on(DeleteObjectsCommand).resolves({});
  cfMock.on(CreateInvalidationCommand).resolves({});
});

describe('putCsv — no PII in logs (#63)', () => {
  test('an editor range-violation save logs no email or edit payload', async () => {
    const auth = await import('../auth-middleware.mjs');
    // One-time override: a range-restricted editor (the default mock is admin).
    auth.validateToken.mockResolvedValueOnce({
      isValid: true,
      user: {
        username: 'editor@example.com', email: 'editor@example.com', sub: 'sub-ed', role: 'editor',
        allowedRanges: { enabled: true, filterGroups: [{ collections: ['ALLOWED-COLL'], floors: [], callNumberRanges: [] }] },
      },
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    // A NEW row in a collection the editor is NOT allowed to touch -> ADD violation
    // (whose `row` carries the full payload). The save still runs the version-save
    // step first (current mapping.csv exists), so this exercises BOTH log sites.
    const row = 'Lib,Lib,FORBIDDEN-COLL,אוסף,100,200,CB_0,d,d,0,L,L,n,n';
    const res = await handler(makeEvent(`${HEADER_LINE}\n${row}`, 'editor-token'));

    expect(res.statusCode).toBe(403); // range-restricted edit rejected
    const logged = [...logSpy.mock.calls, ...warnSpy.mock.calls].map((c) => JSON.stringify(c)).join('\n');
    logSpy.mockRestore();
    warnSpy.mockRestore();
    expect(logged).not.toMatch(/editor@example\.com/); // version-save key (line 83) + identifier (line 107)
    expect(logged).not.toMatch(/FORBIDDEN-COLL/);       // the violations payload (line 107)
  });
});

describe('putCsv — admins are exempt from range restrictions (#128 regression)', () => {
  test('an admin with stale stored ranges can save a row outside those ranges', async () => {
    const auth = await import('../auth-middleware.mjs');
    auth.validateToken.mockResolvedValueOnce({
      isValid: true,
      user: {
        username: 'test-admin', email: 'admin@example.com', role: 'admin',
        allowedRanges: { enabled: true, filterGroups: [{ collections: ['ALLOWED-COLL'], floors: [], callNumberRanges: [] }] },
      },
    });

    const row = 'Lib,Lib,OTHER-COLL,אוסף,100,200,CB_0,d,d,0,L,L,n,n';
    const res = await handler(makeEvent(`${HEADER_LINE}\n${row}`));

    expect(res.statusCode).toBe(200);
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBe(1);
  });
});

describe('putCsv — bundle invariant', () => {
  test('with flag ON: rejects 422 when CSV references a missing shelf', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'true';
    // CSV has a row pointing at MISSING which is not in any SVG.
    const csv = `${HEADER_LINE}\nLib,LibHe,Coll,CollHe,000,999,MISSING,,,0,,,,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(422);
    const body = JSON.parse(resp.body);
    expect(body.errors).toContainEqual(
      expect.objectContaining({
        svgCode: 'MISSING',
        type: 'shelf-not-found',
      })
    );

    // Critically: no write of the new mapping.csv happened.
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBe(0);
  });

  test('with flag OFF: logs but proceeds when CSV references a missing shelf', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'false';
    const csv = `${HEADER_LINE}\nLib,LibHe,Coll,CollHe,000,999,MISSING,,,0,,,,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(200);
    // PutObjectCommand for data/mapping.csv should have been called.
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBeGreaterThan(0);
  });

  test('with flag ON: accepts a valid CSV', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'true';
    const csv = `${HEADER_LINE}\nLib,LibHe,Coll,CollHe,000,999,CB_0,,,0,,,,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(200);
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBeGreaterThan(0);
  });

  // #88: a blank floor must be rejected, NOT silently coerced to floor 0.
  // CB_0 is a real floor-0 shelf, so pre-fix `Number('')===0` makes the row
  // resolve against floor 0 and the save is accepted (200) — the bug. The
  // producer/consumer then disagree on the floor and the Primo highlight fails.
  test('with flag ON: rejects 422 when a row has a blank floor (even if svgCode is a real floor-0 shelf)', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'true';
    // floor column (10th) left blank; svgCode CB_0 IS present on floor 0.
    const csv = `${HEADER_LINE}\nLib,LibHe,Coll,CollHe,000,999,CB_0,,,,,,,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(422);
    const body = JSON.parse(resp.body);
    expect(body.errors).toContainEqual(
      expect.objectContaining({
        svgCode: 'CB_0',
        type: 'invalid-floor',
      })
    );

    // Nothing must be written.
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBe(0);
  });

  // #88 generalization: a non-blank but out-of-range floor ('3') is rejected
  // with the same clear 'invalid-floor' error rather than a confusing
  // 'shelf-not-found'.
  test('with flag ON: rejects 422 with invalid-floor when floor is out of range', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'true';
    const csv = `${HEADER_LINE}\nLib,LibHe,Coll,CollHe,000,999,CB_0,,,3,,,,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(422);
    const body = JSON.parse(resp.body);
    expect(body.errors).toContainEqual(
      expect.objectContaining({
        svgCode: 'CB_0',
        type: 'invalid-floor',
      })
    );
  });
});

// #84: fully-blank rows (every column empty — the line is only commas) are
// dropped before validation and before the write. Partial rows (some content,
// e.g. a shelf but no call-number range) are NOT silently dropped.
describe('putCsv — blank-row sanitation (#84)', () => {
  const storedBody = () => {
    const puts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    return puts.length ? puts[puts.length - 1].args[0].input.Body : null;
  };

  test('with flag ON: a fully-blank row is removed and the save succeeds', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'true';
    const valid = 'Lib,LibHe,"Coll, quoted",CollHe,000,999,CB_0,,,0,,,,';
    const blank = ',,,,,,,,,,,,,';
    const csv = `${HEADER_LINE}\n${valid}\n${blank}\n${valid.replace('999', '998')}\n ,, ,`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(200);
    expect(JSON.parse(resp.body).removedBlankRows).toBe(2);
    expect(storedBody()).toBe(`${HEADER_LINE}\n${valid}\n${valid.replace('999', '998')}`);
  });

  test('a range-restricted editor whose save carries a fully-blank row is not rejected for it', async () => {
    const auth = await import('../auth-middleware.mjs');
    auth.validateToken.mockResolvedValueOnce({
      isValid: true,
      user: {
        username: 'ed', email: 'ed@example.com', sub: 'sub-ed', role: 'editor',
        allowedRanges: { enabled: true, filterGroups: [{ collections: ['ALLOWED-COLL'], floors: [], callNumberRanges: [] }] },
      },
    });
    const current = `${HEADER_LINE}\nLib,LibHe,ALLOWED-COLL,CollHe,000,999,CB_0,,,0,,,,`;
    s3Mock
      .on(GetObjectCommand, { Key: 'data/mapping.csv' })
      .resolves({ Body: transformableStream(current) });

    const resp = await handler(makeEvent(`${current}\n,,,,,,,,,,,,,`, 'editor-token'));

    expect(resp.statusCode).toBe(200);
    expect(storedBody()).toBe(current);
  });

  test('with flag OFF: a partial row (shelf but no range) is kept, not silently removed', async () => {
    process.env.BUNDLE_INVARIANT_ENABLED = 'false';
    const partial = 'Lib,LibHe,Coll,CollHe,,,CB_0,,,0,,,,';
    const csv = `${HEADER_LINE}\n${partial}`;

    const resp = await handler(makeEvent(csv));

    expect(resp.statusCode).toBe(200);
    expect(storedBody()).toBe(csv);
  });
});

describe('putCsv — editor ranges compare call numbers by size (#241)', () => {
  async function saveAsEditor(callNumberRanges, row) {
    const auth = await import('../auth-middleware.mjs');
    auth.validateToken.mockResolvedValueOnce({
      isValid: true,
      user: {
        username: 'test-editor', email: 'editor@example.com', role: 'editor',
        allowedRanges: { enabled: true, filterGroups: [{ collections: [], floors: [], callNumberRanges }] },
      },
    });
    return handler(makeEvent(`${HEADER_LINE}\n${row}`, 'editor-token'));
  }

  test.each([
    ['100', '110'],
    ['095', '095'],
    ['250', '250'],
  ])('an editor limited to 90–300 may save the row %s–%s', async (start, end) => {
    const res = await saveAsEditor([{ start: '90', end: '300' }], `Lib,Lib,COLL,אוסף,${start},${end},CB_0,d,d,0,L,L,n,n`);
    expect(res.statusCode).toBe(200);
  });

  test('an editor limited to 90–95 may not save the row 800–900', async () => {
    const res = await saveAsEditor([{ start: '90', end: '95' }], 'Lib,Lib,COLL,אוסף,800,900,CB_0,d,d,0,L,L,n,n');
    expect(res.statusCode).toBe(403);
    const dataPuts = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv');
    expect(dataPuts.length).toBe(0);
  });
});

describe('putCsv — a limited editor and look-alike rows (#300)', () => {
  // Two different shelves of another room share collection, floor and range,
  // as dozens of rows in the real table do.
  const mine = 'Lib,LibHe,MINE,שלי,100,110,CB_0,d,d,0,1 A,1 א,,';
  const twinA = 'Lib,LibHe,OTHER,אחר,930.5,930.5,CB_0,d,d,0,12 A,12 א,,';
  const twinB = 'Lib,LibHe,OTHER,אחר,930.5,930.5,CB_0,d,d,0,12 B,12 ב,,';
  const same = 'Lib,LibHe,OTHER,אחר,940,950,CB_0,d,d,0,13 A,13 א,,';
  const before = [mine, twinA, twinB, same, same];

  async function saveAsLimitedEditor(rows) {
    const auth = await import('../auth-middleware.mjs');
    auth.validateToken.mockResolvedValueOnce({
      isValid: true,
      user: {
        username: 'test-editor', email: 'editor@example.com', sub: 'sub-ed', role: 'editor',
        allowedRanges: { enabled: true, filterGroups: [{ collections: ['MINE'], floors: [], callNumberRanges: [] }] },
      },
    });
    s3Mock
      .on(GetObjectCommand, { Key: 'data/mapping.csv' })
      .resolves({ Body: transformableStream([HEADER_LINE, ...before].join('\n')) });
    const res = await handler(makeEvent([HEADER_LINE, ...rows].join('\n'), 'editor-token'));
    const written = s3Mock
      .commandCalls(PutObjectCommand)
      .filter((c) => c.args[0].input.Key === 'data/mapping.csv')
      .map((c) => c.args[0].input.Body);
    return { status: res.statusCode, written };
  }

  test.each([
    ['changes the range of a row', [mine.replace('110', '109'), twinA, twinB, same, same]],
    ['changes the label of a row', [mine.replace('1 A', '1 A new'), twinA, twinB, same, same]],
    ['adds a row', [mine, mine.replace('100,110', '111,120'), twinA, twinB, same, same]],
    ['deletes a row', [twinA, twinB, same, same]],
  ])('in their own area: %s → saved', async (_what, rows) => {
    const { status, written } = await saveAsLimitedEditor(rows);
    expect(status).toBe(200);
    expect(written).toEqual([[HEADER_LINE, ...rows].join('\n')]);
  });

  test.each([
    ['changes the first look-alike', [mine, twinA.replace('12 A', '12 X'), twinB, same, same]],
    ['changes the last look-alike', [mine, twinA, twinB.replace('12 B', '12 X'), same, same]],
    ['deletes one look-alike', [mine, twinA, same, same]],
    ['deletes one of two identical rows', [mine, twinA, twinB, same]],
    ['adds a copy of an existing row', [mine, twinA, twinB, same, same, same]],
    ['replaces one look-alike with a copy of the other', [mine, twinA, twinA, same, same]],
    ['moves their own row into the other area', [mine.replace('MINE', 'OTHER'), twinA, twinB, same, same]],
    ['takes over a row of the other area', [mine, twinA.replace('OTHER', 'MINE'), twinB, same, same]],
  ])('outside their area: %s → refused, nothing written', async (_what, rows) => {
    const { status, written } = await saveAsLimitedEditor(rows);
    expect(status).toBe(403);
    expect(written).toEqual([]);
  });
});

describe('putCsv — a save made from an outdated table (#303)', () => {
  const row = 'Lib,LibHe,Coll,CollHe,000,999,CB_0,,,0,,,,';
  const csv = `${HEADER_LINE}\n${row}`;

  function tableIsNow(version) {
    s3Mock
      .on(GetObjectCommand, { Key: 'data/mapping.csv' })
      .resolves({ Body: transformableStream(`${HEADER_LINE}\n`), ETag: `"${version}"` });
  }
  function save(baseVersion) {
    const event = makeEvent(csv);
    event.body = JSON.stringify({ ...JSON.parse(event.body), baseVersion });
    return handler(event);
  }
  const puts = () => s3Mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input);

  test('is refused with 409, and neither the table nor a version is written', async () => {
    tableIsNow('newer');
    const res = await save('older');
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('TABLE_CHANGED');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
    expect(puts()).toEqual([]);
  });

  test('a save made from the current table is stored, and says which version it became', async () => {
    tableIsNow('current');
    s3Mock.on(PutObjectCommand, { Key: 'data/mapping.csv' }).resolves({ ETag: '"next"' });
    const res = await save('current');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).tableVersion).toBe('next');
    expect(puts().filter((p) => p.Key === 'data/mapping.csv').map((p) => p.Body)).toEqual([csv]);
  });

  test('a colleague who saves in the same instant is not overwritten: 409', async () => {
    tableIsNow('current');
    // Storage itself refuses the write when the table is no longer that version.
    s3Mock.on(PutObjectCommand, { Key: 'data/mapping.csv' }).callsFake((input) => {
      if (input.IfMatch === '"current"') {
        throw Object.assign(new Error('At least one of the pre-conditions you specified did not hold'), { name: 'PreconditionFailed' });
      }
      return {};
    });
    const res = await save('current');
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('TABLE_CHANGED');
  });

  test('when the current table cannot be read, the save is not written blindly', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'data/mapping.csv' }).rejects(Object.assign(new Error('slow down'), { name: 'SlowDown' }));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await save('current');
    errSpy.mockRestore();
    expect(res.statusCode).toBe(500);
    expect(puts()).toEqual([]);
  });

  test('a screen that does not say which version it started from saves as before', async () => {
    tableIsNow('newer');
    const res = await handler(makeEvent(csv));
    expect(res.statusCode).toBe(200);
    expect(puts().filter((p) => p.Key === 'data/mapping.csv')).toHaveLength(1);
  });
});
