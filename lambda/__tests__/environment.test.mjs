/**
 * Issue #283 (part 1 of #282, the practice copy): every server function takes
 * the storage bucket, cache id and login-pool id from one settings file,
 * chosen by its own function name, and never falls back to the live values.
 *
 * Boundaries: the settings module's answer for a function name, a real handler
 * (getCsv) run under a copy's name, and the source files themselves (no live
 * value written anywhere else).
 */
import { jest } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, GetObjectCommand, PutObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3';

jest.unstable_mockModule('../auth-middleware.mjs', () => ({
  validateToken: jest.fn().mockResolvedValue({ isValid: true, user: { username: 'u', role: 'admin' } }),
  createAuthResponse: jest.fn((statusCode, body) => ({ statusCode, body: JSON.stringify(body) })),
}));

const LIVE_BUCKET = 'tau-cenlib-primo-assets-hagay-3602';
const LIVE_DISTRIBUTION = 'E5SR0E5GM5GSB';
const LIVE_POOL = 'us-east-1_g9q5cPhVg';

const here = dirname(fileURLToPath(import.meta.url));
const lambdaDir = join(here, '..');
const s3Mock = mockClient(S3Client);

let env;
let savedName;
beforeAll(async () => { env = await import('../shared/environment.mjs'); });
beforeEach(() => { savedName = process.env.AWS_LAMBDA_FUNCTION_NAME; s3Mock.reset(); });
afterEach(() => {
  if (savedName === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  else process.env.AWS_LAMBDA_FUNCTION_NAME = savedName;
});

/** Runs a check while the sandbox has no addresses, as before it was built (#297; owner approved 2026-12-22). */
async function withoutSandboxValues(check) {
  const sandbox = env.__test.COPIES.find((c) => c.name === 'sandbox');
  const saved = { ...sandbox };
  Object.assign(sandbox, { bucket: '', distributionId: '', userPoolId: '' });
  try { await check(); } finally { Object.assign(sandbox, saved); }
}

describe('the function name chooses the copy (#283)', () => {
  test('a live function name (primo-maps-…) gets the live values', () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-getCsv';
    expect(env.bucket()).toBe(LIVE_BUCKET);
    expect(env.distributionId()).toBe(LIVE_DISTRIBUTION);
    expect(env.userPoolId()).toBe(LIVE_POOL);
  });

  test('a copy name (primo-maps-sb-…) never gets the live values, although it also starts with primo-maps-', () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-getCsv';
    for (const read of [env.bucket, env.distributionId, env.userPoolId]) {
      let value;
      try { value = read(); } catch { value = undefined; }
      expect([LIVE_BUCKET, LIVE_DISTRIBUTION, LIVE_POOL]).not.toContain(value);
    }
  });

  test('a copy name refuses to run while the copy has no values yet', () => withoutSandboxValues(() => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-getCsv';
    expect(() => env.bucket()).toThrow(/not set up/i);
  }));

  test.each([['some-other-function'], ['primo-mapsgetCsv'], ['']])(
    'an unknown function name (%p) refuses to run', (name) => {
      process.env.AWS_LAMBDA_FUNCTION_NAME = name;
      expect(() => env.bucket()).toThrow(/not set up/i);
    });

  // Code review of PR 287: only an exact live name is live.
  test.each([['primo-maps-sandbox-getCsv'], ['primo-maps-SB-getCsv'], ['primo-maps-sb_putCsv'], ['primo-maps-sb-'], ['primo-maps-'],
    // Second review of PR 287: letters-only names that are not a real function.
    ['primo-maps-sbGetCsv'], ['primo-maps-practicePutCsv'], ['primo-maps-test'], ['primo-maps-sb-practicePutCsv']])(
    'a near-miss name (%p) refuses to run, never live', (name) => {
      process.env.AWS_LAMBDA_FUNCTION_NAME = name;
      expect(() => env.bucket()).toThrow(/not set up/i);
    });

  test('a copy function carrying the live login-pool setting still never gets the live pool', () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-createUser';
    process.env.COGNITO_USER_POOL_ID = LIVE_POOL;
    try {
      let value;
      try { value = env.userPoolId(); } catch { value = undefined; }
      expect(value).not.toBe(LIVE_POOL);
    } finally { delete process.env.COGNITO_USER_POOL_ID; }
  });

  test('a live function with an explicit login-pool setting still uses it, as before', () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-listUsers';
    process.env.COGNITO_USER_POOL_ID = 'us-east-1_explicit';
    try { expect(env.userPoolId()).toBe('us-east-1_explicit'); }
    finally { delete process.env.COGNITO_USER_POOL_ID; }
  });

  test('no function name at all refuses to run', () => {
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    expect(() => env.bucket()).toThrow(/not set up/i);
  });
});

describe('the list of real function names (second review of PR 287)', () => {
  test('it names exactly the server functions in this folder', () => {
    const handlers = readdirSync(lambdaDir)
      .filter((f) => f.endsWith('.mjs') && readFileSync(join(lambdaDir, f), 'utf8').includes('export const handler'))
      .map((f) => f.replace(/\.mjs$/, ''))
      .sort();
    expect([...env.__test.FUNCTIONS].sort()).toEqual(handlers);
  });

  test.each([['primo-maps-getCsv'], ['primo-maps-promoteStaging'], ['primo-maps-uploadSvg']])('%s is live', (name) => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = name;
    expect(env.bucket()).toBe(LIVE_BUCKET);
  });
});

describe('a copy that is not set up answers readably (second review of PR 287)', () => {
  test.each([['validateStaging'], ['restoreVersion'], ['getStagingStatus'], ['listSvg']])(
    '%s answers 500 with the CORS header and "not set up", instead of crashing', (fn) => withoutSandboxValues(async () => {
      const { handler } = await import(`../${fn}.mjs`);
      process.env.AWS_LAMBDA_FUNCTION_NAME = `primo-maps-sb-${fn}`;
      const res = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer t' } });
      expect(res.statusCode).toBe(500);
      expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
      expect(JSON.parse(res.body).error).toMatch(/not set up/i);
    }));
});

describe('a real server function run as the copy (#283)', () => {
  test('getCsv under a copy name does not read the live storage', async () => {
    const { handler } = await import('../getCsv.mjs');
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-getCsv';
    s3Mock.on(GetObjectCommand).resolves({});
    let res;
    try { res = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer t' } }); } catch { res = null; }
    expect(res === null || res.statusCode >= 500).toBe(true);
    const liveReads = s3Mock.commandCalls(GetObjectCommand).filter((c) => c.args[0].input.Bucket === LIVE_BUCKET);
    expect(liveReads).toHaveLength(0);
  });
});

describe('a copy with only some values filled in (code review of PR 287)', () => {
  test('putCsv refuses before writing anything', async () => {
    const sandbox = env.__test.COPIES.find((c) => c.name === 'sandbox');
    const saved = { ...sandbox };
    Object.assign(sandbox, { bucket: 'practice-bucket', distributionId: '', userPoolId: '' });
    try {
      const { handler } = await import('../putCsv.mjs');
      process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-putCsv';
      s3Mock.on(PutObjectCommand).resolves({});
      s3Mock.on(CopyObjectCommand).resolves({});
      s3Mock.on(GetObjectCommand).resolves({});
      let res;
      try {
        res = await handler({ httpMethod: 'PUT', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ csv: 'a,b\n1,2' }) });
      } catch { res = null; }
      expect(res === null || res.statusCode >= 500).toBe(true);
      expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
      expect(s3Mock.commandCalls(CopyObjectCommand)).toHaveLength(0);
    } finally { Object.assign(sandbox, saved); }
  });
});

describe('the live values are written only in the settings file (#283)', () => {
  const files = [
    ...readdirSync(lambdaDir).filter((f) => f.endsWith('.mjs')).map((f) => join(lambdaDir, f)),
    ...readdirSync(join(lambdaDir, 'shared')).filter((f) => f.endsWith('.mjs')).map((f) => join(lambdaDir, 'shared', f)),
  ].filter((f) => !f.endsWith(join('shared', 'environment.mjs')));

  test.each([[LIVE_BUCKET], [LIVE_DISTRIBUTION], [LIVE_POOL]])('%s appears in no other server file', (value) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(value)).map((f) => f.slice(lambdaDir.length + 1));
    expect(offenders).toEqual([]);
  });
});
