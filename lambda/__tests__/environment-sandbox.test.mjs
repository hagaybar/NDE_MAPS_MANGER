/**
 * Issue #297 (umbrella #282): the server knows the practice copy's (sandbox's)
 * storage, cache and login pool, and neither copy ever uses a value of the other.
 *
 * Boundaries: the settings module's answer for a function name, and real
 * handlers run under the sandbox's function names.
 */
import { jest } from '@jest/globals';
import { mockClient } from 'aws-sdk-client-mock';
import { sdkStreamMixin } from '@smithy/util-stream';
import { Readable } from 'stream';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';

jest.unstable_mockModule('../auth-middleware.mjs', () => ({
  validateToken: jest.fn().mockResolvedValue({ isValid: true, user: { username: 'u', role: 'admin' } }),
  createAuthResponse: jest.fn((statusCode, body) => ({ statusCode, body: JSON.stringify(body) })),
}));

const SANDBOX = ['primo-maps-sb-assets-d5b878', 'E1LHAKZFOYO26Y', 'us-east-1_cDZkm6PO3'];
const LIVE = ['tau-cenlib-primo-assets-hagay-3602', 'E5SR0E5GM5GSB', 'us-east-1_g9q5cPhVg'];

let env;
let savedName;
beforeAll(async () => { env = await import('../shared/environment.mjs'); });
beforeEach(() => { savedName = process.env.AWS_LAMBDA_FUNCTION_NAME; delete process.env.COGNITO_USER_POOL_ID; });
afterEach(() => {
  delete process.env.COGNITO_USER_POOL_ID;
  if (savedName === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  else process.env.AWS_LAMBDA_FUNCTION_NAME = savedName;
});
const values = () => [env.bucket(), env.distributionId(), env.userPoolId()];

describe('the sandbox and live each use only their own values (#297)', () => {
  test('every sandbox function gets exactly the sandbox values', () => {
    for (const fn of env.__test.FUNCTIONS) {
      process.env.AWS_LAMBDA_FUNCTION_NAME = `primo-maps-sb-${fn}`;
      expect(env.notSetUpResponse()).toBeNull();
      expect(values()).toEqual(SANDBOX);
    }
  });

  test('every live function still gets exactly the live values', () => {
    for (const fn of env.__test.FUNCTIONS) {
      process.env.AWS_LAMBDA_FUNCTION_NAME = `primo-maps-${fn}`;
      expect(values()).toEqual(LIVE);
    }
  });

  test('a sandbox function that carries the live login-pool setting uses the sandbox pool', () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-createUser';
    process.env.COGNITO_USER_POOL_ID = LIVE[2];
    expect(env.userPoolId()).toBe(SANDBOX[2]);
  });
});

describe('real server functions run as the sandbox (#297)', () => {
  test('getCsv reads the sandbox storage only', async () => {
    const s3 = mockClient(S3Client);
    s3.on(GetObjectCommand).callsFake(() => ({ Body: sdkStreamMixin(Readable.from(['a,b\n1,2'])) }));
    const { handler } = await import('../getCsv.mjs');
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-getCsv';
    const res = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer t' } });
    expect(res.statusCode).toBe(200);
    expect(s3.commandCalls(GetObjectCommand).map((c) => c.args[0].input.Bucket)).toEqual([SANDBOX[0]]);
    s3.restore();
  });

  test('listUsers reads the sandbox login pool only', async () => {
    const cognito = mockClient(CognitoIdentityProviderClient);
    cognito.on(ListUsersCommand).resolves({ Users: [] });
    const { handler } = await import('../listUsers.mjs');
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'primo-maps-sb-listUsers';
    const res = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer t' } });
    expect(res.statusCode).toBe(200);
    expect(cognito.commandCalls(ListUsersCommand).map((c) => c.args[0].input.UserPoolId)).toEqual([SANDBOX[2]]);
    cognito.restore();
  });
});
