/**
 * #43 — unexpected failures in listSvg, validateStaging and getStagingStatus
 * must come back as a 500 JSON { error } that carries Access-Control-Allow-Origin
 * (so the browser shows the real error), never an uncaught throw that API
 * Gateway turns into a bare 502 with no CORS header.
 *
 * Boundary: each Lambda's handler(event) -> response contract. Only the sign-in
 * check (validateToken) is stubbed; the real createAuthResponse and role checks run.
 */
import { jest } from '@jest/globals';
import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { Readable } from 'stream';

const s3Mock = mockClient(S3Client);

const actualAuth = await import('../auth-middleware.mjs');
const validateToken = jest.fn();
jest.unstable_mockModule('../auth-middleware.mjs', () => ({ ...actualAuth, validateToken }));

const { handler: listSvg } = await import('../listSvg.mjs');
const { handler: validateStaging } = await import('../validateStaging.mjs');
const { handler: getStagingStatus } = await import('../getStagingStatus.mjs');

const ADMIN = { isValid: true, user: { sub: 'alice', username: 'alice', role: 'admin' } };
const EDITOR = { isValid: true, user: { sub: 'ed', username: 'ed', role: 'editor' } };
const VIEWER = { isValid: true, user: { sub: 'v', username: 'v', role: 'viewer' } };
const NO_TOKEN = { isValid: false, statusCode: 401, error: 'Missing authorization token' };

const ev = (method = 'GET') => ({ httpMethod: method, headers: { authorization: 'Bearer t' }, body: '{}' });
const body = (s) => ({ get Body() { return Readable.from([Buffer.from(s)]); } });
const noSuchKey = () => Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
const accessDenied = () => Object.assign(new Error('Access Denied'), { name: 'AccessDenied' });

function expectCorsError500(resp) {
  expect(resp.statusCode).toBe(500);
  expect(resp.headers['Access-Control-Allow-Origin']).toBe('*');
  const parsed = JSON.parse(resp.body);
  expect(typeof parsed.error).toBe('string');
  expect(parsed.error.length).toBeGreaterThan(0);
  return parsed;
}

const CSV_HEADER = 'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe';
const CSV = `${CSV_HEADER}\nLib,LibHe,Coll,CollHe,000,999,CB_0,,,0,,,,\nLib,LibHe,Coll,CollHe,000,999,CC_X,,,1,,,,\n`;
const shelfSvg = (id) => `<svg><rect id="${id}" data-map-object="shelf"/></svg>`;

// A complete staging area: all three floors and the CSV staged, production present.
function stageEverything() {
  s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).resolves(
    body(JSON.stringify({ locked: true, owner: 'alice', files: ['maps/floor_1.svg'] })));
  s3Mock.on(GetObjectCommand, { Key: 'staging/maps/floor_0.svg' }).resolves(body(shelfSvg('CB_0')));
  s3Mock.on(GetObjectCommand, { Key: 'staging/maps/floor_1.svg' }).resolves(body(shelfSvg('CC_X')));
  s3Mock.on(GetObjectCommand, { Key: 'staging/maps/floor_2.svg' }).resolves(body('<svg/>'));
  s3Mock.on(GetObjectCommand, { Key: 'staging/data/mapping.csv' }).resolves(body(CSV));
  s3Mock.on(GetObjectCommand, { Key: 'maps/floor_0.svg' }).resolves(body(shelfSvg('CB_0')));
  s3Mock.on(GetObjectCommand, { Key: 'maps/floor_1.svg' }).resolves(body(shelfSvg('CC_X')));
  s3Mock.on(GetObjectCommand, { Key: 'maps/floor_2.svg' }).resolves(body('<svg/>'));
  s3Mock.on(PutObjectCommand).resolves({});
}

beforeEach(() => {
  s3Mock.reset();
  validateToken.mockReset();
  validateToken.mockResolvedValue(ADMIN);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

describe('#43 listSvg (GET /api/svg)', () => {
  test('sign-in check throws (e.g. key lookup fails) -> 500 JSON { error } with CORS', async () => {
    validateToken.mockRejectedValue(new Error('JWKS fetch failed'));
    expectCorsError500(await listSvg(ev()));
  });

  test('storage throws while listing -> 500 JSON { error } with CORS', async () => {
    s3Mock.on(ListObjectsV2Command).rejects(accessDenied());
    expectCorsError500(await listSvg(ev()));
  });

  test('unchanged: success lists only .svg files with name/size/lastModified', async () => {
    const when = new Date('2026-01-02T03:04:05Z');
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: [
      { Key: 'maps/floor_0.svg', Size: 10, LastModified: when },
      { Key: 'maps/readme.txt', Size: 1, LastModified: when },
    ] });
    validateToken.mockResolvedValue(EDITOR);
    const resp = await listSvg(ev());
    expect(resp.statusCode).toBe(200);
    expect(resp.headers['Access-Control-Allow-Origin']).toBe('*');
    expect(JSON.parse(resp.body)).toEqual({
      success: true,
      files: [{ name: 'floor_0.svg', size: 10, lastModified: '2026-01-02T03:04:05.000Z' }],
    });
  });

  test('unchanged: 401 without a valid sign-in, 403 for a viewer', async () => {
    validateToken.mockResolvedValue(NO_TOKEN);
    let resp = await listSvg(ev());
    expect(resp.statusCode).toBe(401);
    expect(JSON.parse(resp.body)).toEqual({ error: 'Missing authorization token' });
    validateToken.mockResolvedValue(VIEWER);
    resp = await listSvg(ev());
    expect(resp.statusCode).toBe(403);
  });
});

describe('#43 validateStaging (POST /api/staging/validate)', () => {
  test('sign-in check throws -> 500 JSON { error } with CORS', async () => {
    validateToken.mockRejectedValue(new Error('JWKS fetch failed'));
    expectCorsError500(await validateStaging(ev('POST')));
  });

  test('malformed staged SVG that cannot be parsed -> 500 JSON { error } with CORS', async () => {
    stageEverything();
    s3Mock.on(GetObjectCommand, { Key: 'staging/maps/floor_1.svg' }).resolves(body('<svg><rect unclosed'));
    expectCorsError500(await validateStaging(ev('POST')));
  });

  test('storage error reading the staging state -> 500 JSON { error } with CORS', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).rejects(accessDenied());
    expectCorsError500(await validateStaging(ev('POST')));
  });

  test('storage error reading a staged file -> 500 JSON { error } with CORS', async () => {
    stageEverything();
    s3Mock.on(GetObjectCommand, { Key: 'staging/data/mapping.csv' }).rejects(accessDenied());
    expectCorsError500(await validateStaging(ev('POST')));
  });

  test('storage error (not "missing") reading a PRODUCTION floor SVG for comparison -> 500, no validation result', async () => {
    stageEverything();
    s3Mock.on(GetObjectCommand, { Key: 'maps/floor_1.svg' }).rejects(accessDenied());
    const parsed = expectCorsError500(await validateStaging(ev('POST')));
    expect(parsed).not.toHaveProperty('ok');
    expect(parsed).not.toHaveProperty('summary');
    // No validation result was recorded either.
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
  });

  test('unchanged: a production floor SVG that does not exist counts as having no shelves', async () => {
    stageEverything();
    s3Mock.on(GetObjectCommand, { Key: 'maps/floor_1.svg' }).rejects(noSuchKey());
    const resp = await validateStaging(ev('POST'));
    expect(resp.statusCode).toBe(200);
    const parsed = JSON.parse(resp.body);
    expect(parsed.ok).toBe(true);
    expect(parsed.summary.newlyAddedShelves).toEqual([{ svgCode: 'CC_X', floor: 1 }]);
  });

  test('unchanged: 401 without sign-in, 403 for an editor, 409 when no staging is active', async () => {
    validateToken.mockResolvedValue(NO_TOKEN);
    expect((await validateStaging(ev('POST'))).statusCode).toBe(401);
    validateToken.mockResolvedValue(EDITOR);
    expect((await validateStaging(ev('POST'))).statusCode).toBe(403);
    validateToken.mockResolvedValue(ADMIN);
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).rejects(noSuchKey());
    const resp = await validateStaging(ev('POST'));
    expect(resp.statusCode).toBe(409);
    expect(JSON.parse(resp.body)).toEqual({ error: 'No staging area is currently active' });
  });
});

describe('#43 getStagingStatus (GET /api/staging/status)', () => {
  test('sign-in check throws -> 500 JSON { error } with CORS', async () => {
    validateToken.mockRejectedValue(new Error('JWKS fetch failed'));
    expectCorsError500(await getStagingStatus(ev()));
  });

  test('storage error other than "no staging" -> 500 JSON { error } with CORS', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).rejects(accessDenied());
    expectCorsError500(await getStagingStatus(ev()));
  });

  test('unreadable staging state file -> 500 JSON { error } with CORS', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).resolves(body('{not json'));
    expectCorsError500(await getStagingStatus(ev()));
  });

  test('unchanged: no staging -> 200 empty state; 401 without sign-in; 403 for an editor', async () => {
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).rejects(noSuchKey());
    const resp = await getStagingStatus(ev());
    expect(resp.statusCode).toBe(200);
    expect(JSON.parse(resp.body)).toEqual({ locked: false, owner: null, files: [], lastValidated: null });
    validateToken.mockResolvedValue(NO_TOKEN);
    expect((await getStagingStatus(ev())).statusCode).toBe(401);
    validateToken.mockResolvedValue(EDITOR);
    expect((await getStagingStatus(ev())).statusCode).toBe(403);
  });
});
