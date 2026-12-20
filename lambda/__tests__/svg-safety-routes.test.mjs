/**
 * Issue #205: every floor plan is checked the same way the patron map (Primo
 * add-on) cleans it, before anything is saved or published.
 *
 * Boundary: the Lambda API contract (status, body) and what reaches S3.
 * Only sign-in is mocked; S3 and CloudFront are mocked clients.
 */
import { jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Readable } from 'stream';
import { mockClient } from 'aws-sdk-client-mock';
import {
  S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, CopyObjectCommand,
  DeleteObjectCommand, ListObjectsV2Command, DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';

jest.unstable_mockModule('../auth-middleware.mjs', () => ({
  validateToken: jest.fn(),
  createAuthResponse: jest.fn((statusCode, body) => ({ statusCode, body: JSON.stringify(body) })),
}));

const s3Mock = mockClient(S3Client);
const cfMock = mockClient(CloudFrontClient);

const here = dirname(fileURLToPath(import.meta.url));
const LIVE = [0, 1, 2].map((n) => ({
  floor: n,
  svg: readFileSync(join(here, '..', '..', 'maps', `floor_${n}.svg`), 'utf-8'),
}));

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XL = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const SHELF = '<rect id="CB_0" data-map-object="shelf"/>';
const wrap = (inner, rootAttrs = '') => `<svg ${NS} ${XL}${rootAttrs}>${SHELF}${inner}</svg>`;

// Each sample has a shelf, so only the safety rule can refuse it.
const FORBIDDEN = [
  ['a script element', wrap('<script>1</script>'), 'ELEMENT'],
  ['embedded web content (foreignObject)', wrap('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>'), 'ELEMENT'],
  ['a link element <a>', wrap('<a href="#CB_0"><rect/></a>'), 'ELEMENT'],
  ['an onload attribute', wrap('', ' onload="x()"'), 'ATTRIBUTE'],
  ['a javascript: href', wrap('<use xlink:href="javascript:x()"/>'), 'ATTRIBUTE'],
  ['an external href', wrap('<image href="https://example.org/a.png"/>'), 'ATTRIBUTE'],
  ['an external url(...) in style', wrap('<rect style="fill:url(https://example.org/p.svg#g)"/>'), 'ATTRIBUTE'],
  ['an external url(...) in fill', wrap('<rect fill="url(https://example.org/p.svg#g)"/>'), 'ATTRIBUTE'],
  ['a quoted external url(\'...\')', wrap('<rect fill="url(\'https://example.org/p.svg#g\')"/>'), 'ATTRIBUTE'],
  // Third code review of PR 279.
  ['a quoted same-file url(\'#...\') the patron map would remove', wrap('<rect fill="url(\'#p\')"/>'), 'ATTRIBUTE'],
  ['a backslash escape in style', wrap('<rect style="fill:\\75 rl(https://example.org/x.svg#a)"/>'), 'ATTRIBUTE'],
  ['an image-set in style', wrap('<rect style="mask-image:image-set(\'https://example.org/p.png\' 1x)"/>'), 'ATTRIBUTE'],
  ['a stylesheet instruction before the map', '<?xml-stylesheet href="https://example.org/x.css"?>' + wrap(''), 'ELEMENT'],
  // Fourth code review of PR 279.
  ['a web-page frame in the Inkscape namespace', wrap('<iframe xmlns="http://www.inkscape.org/namespaces/inkscape" srcdoc="x"/>'), 'ELEMENT'],
  ['an outside src on a picture inside a description', wrap('<desc><image src="https://example.org/t.png"/></desc>'), 'ATTRIBUTE'],
  // Fifth code review of PR 279.
  ['a CDATA section', wrap('<desc><text><![CDATA[><img src=x onerror=alert(1)>]]></text></desc>'), 'ELEMENT'],
  ['a control character in text', wrap('<text>a\u000Bb</text>'), 'NOT_SVG'],
  // Sixth code review of PR 279.
  ['a reference to a forbidden character', wrap('<text>&#1;</text>'), 'NOT_SVG'],
  ['a "]]>" in text', wrap('<text>a ]]> b</text>'), 'NOT_SVG'],
  ['a DOCTYPE/ENTITY declaration', `<!DOCTYPE svg [<!ENTITY x "y">]>${wrap('<text>&x;</text>')}`, 'DOCTYPE'],
  ['a file that is not well-formed', `<svg ${NS}>${SHELF}<g></svg>`, 'NOT_SVG'],
  ['a root that is not svg', `<html ${NS}>${SHELF}</html>`, 'NOT_SVG'],
  ['an svg root without the SVG namespace', `<svg>${SHELF}</svg>`, 'NOT_SVG'],
];

function streamFromString(s) { return { get Body() { return Readable.from([Buffer.from(s)]); } }; }
const noSuchKey = () => Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });

let auth, uploadSvg, uploadStagingSvg, promoteStaging;
beforeAll(async () => {
  auth = await import('../auth-middleware.mjs');
  ({ handler: uploadSvg } = await import('../uploadSvg.mjs'));
  ({ handler: uploadStagingSvg } = await import('../uploadStagingSvg.mjs'));
  ({ handler: promoteStaging } = await import('../promoteStaging.mjs'));
});

beforeEach(() => {
  s3Mock.reset();
  cfMock.reset();
  s3Mock.on(HeadObjectCommand).rejects(Object.assign(new Error('NotFound'), { name: 'NotFound' }));
  s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).rejects(noSuchKey());
  s3Mock.on(PutObjectCommand).resolves({});
  s3Mock.on(CopyObjectCommand).resolves({});
  s3Mock.on(DeleteObjectCommand).resolves({});
  s3Mock.on(ListObjectsV2Command).resolves({ Contents: [] });
  s3Mock.on(DeleteObjectsCommand).resolves({});
  cfMock.on(CreateInvalidationCommand).resolves({});
  auth.validateToken.mockResolvedValue({
    isValid: true, user: { sub: 'alice', username: 'alice', role: 'admin' },
  });
});

const puts = () => s3Mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input);
const putKeys = () => puts().map((p) => p.Key);

function direct(filename, content) {
  return uploadSvg({ httpMethod: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ filename, content }) });
}
function staged(floor, svg) {
  return uploadStagingSvg({
    httpMethod: 'POST', headers: { authorization: 'Bearer t' },
    body: JSON.stringify({ floor, svgBase64: Buffer.from(svg).toString('base64') }),
  });
}

describe('direct "Upload New Map" (uploadSvg) refuses unsafe floor plans (#205)', () => {
  test.each(FORBIDDEN)('%s: 400 UNSAFE_SVG, problems listed, nothing written', async (_name, svg, code) => {
    const res = await direct('legend.svg', svg);
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.code).toBe('UNSAFE_SVG');
    expect(body.problems.map((p) => p.code)).toContain(code);
    expect(puts()).toHaveLength(0);
  });

  test.each(LIVE)('the live floor plan floor_$floor.svg is accepted unchanged under another name', async ({ floor, svg }) => {
    const res = await direct(`copy_of_floor_${floor}.svg`, svg);
    expect(res.statusCode).toBe(200);
    const put = puts().find((p) => p.Key === `maps/copy_of_floor_${floor}.svg`);
    expect(put.Body).toBe(svg);
  });

  test('a live floor-plan name is refused with code LIVE_FLOOR_PLAN', async () => {
    const res = await direct('floor_1.svg', LIVE[1].svg);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe('LIVE_FLOOR_PLAN');
    expect(puts()).toHaveLength(0);
  });
});

describe('map replacement upload (uploadStagingSvg) refuses unsafe floor plans (#205)', () => {
  test.each(FORBIDDEN)('%s: 400 UNSAFE_SVG, problems listed, nothing written', async (_name, svg, code) => {
    const res = await staged(1, svg);
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.code).toBe('UNSAFE_SVG');
    expect(body.problems.map((p) => p.code)).toContain(code);
    expect(puts()).toHaveLength(0);
  });

  test.each(LIVE)('the live floor plan floor_$floor.svg is accepted unchanged', async ({ floor, svg }) => {
    const res = await staged(floor, svg);
    expect(res.statusCode).toBe(200);
    const put = puts().find((p) => p.Key === `staging/maps/floor_${floor}.svg`);
    expect(put.Body).toBe(svg);
  });
});

describe('publishing (promoteStaging) re-checks every staged floor plan (#205)', () => {
  function stage(files) {
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).resolves(
      streamFromString(JSON.stringify({ locked: true, owner: 'alice', files: Object.keys(files) }))
    );
    for (const n of [0, 1, 2]) {
      const k = `maps/floor_${n}.svg`;
      if (files[k]) s3Mock.on(GetObjectCommand, { Key: `staging/${k}` }).resolves(streamFromString(files[k]));
      else s3Mock.on(GetObjectCommand, { Key: `staging/${k}` }).rejects(noSuchKey());
      s3Mock.on(GetObjectCommand, { Key: k }).resolves(streamFromString(LIVE[n].svg));
    }
    s3Mock.on(GetObjectCommand, { Key: 'staging/data/mapping.csv' }).rejects(noSuchKey());
    s3Mock.on(GetObjectCommand, { Key: 'data/mapping.csv' }).resolves(streamFromString(
      'libraryName,libraryNameHe,collectionName,collectionNameHe,rangeStart,rangeEnd,svgCode,description,descriptionHe,floor,shelfLabel,shelfLabelHe,notes,notesHe\n'
    ));
  }

  test.each(FORBIDDEN)('a staged map with %s: refused 422 UNSAFE_SVG, live maps unchanged, staging kept', async (_name, svg) => {
    stage({ 'maps/floor_1.svg': svg });
    const res = await promoteStaging({ httpMethod: 'POST', headers: { authorization: 'Bearer t' }, body: '{}' });
    expect(res.statusCode).toBe(422);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('UNSAFE_SVG');
    expect(body.problems.length).toBeGreaterThan(0);
    // Nothing live was written or copied, and staging (lock included) is kept.
    expect(putKeys().filter((k) => !k.startsWith('staging/'))).toEqual([]);
    expect(putKeys()).not.toContain('staging/.meta.json');
    expect(s3Mock.commandCalls(CopyObjectCommand)).toHaveLength(0);
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
    expect(cfMock.commandCalls(CreateInvalidationCommand)).toHaveLength(0);
  });

  test('a staged map listed but missing does not crash publishing (code review of PR 279)', async () => {
    stage({});
    s3Mock.on(GetObjectCommand, { Key: 'staging/.meta.json' }).resolves(
      streamFromString(JSON.stringify({ locked: true, owner: 'alice', files: ['maps/floor_1.svg'] }))
    );
    const res = await promoteStaging({ httpMethod: 'POST', headers: { authorization: 'Bearer t' }, body: '{}' });
    // Handled as before the safety check existed: the publish step's own
    // answer (here its rollback report), not an unhandled crash.
    const body = JSON.parse(res.body);
    expect(body.code).not.toBe('UNSAFE_SVG');
    expect(body.recovery).toBe('rolled-back');
  });

  test('a safe staged map (a live floor plan) still publishes', async () => {
    stage({ 'maps/floor_2.svg': LIVE[2].svg });
    const res = await promoteStaging({ httpMethod: 'POST', headers: { authorization: 'Bearer t' }, body: '{}' });
    expect(res.statusCode).toBe(200);
    expect(putKeys()).toContain('maps/floor_2.svg');
  });
});
