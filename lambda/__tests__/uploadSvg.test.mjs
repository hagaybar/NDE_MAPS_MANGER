/**
 * Issue #277: the direct map-file upload (uploadSvg) is for administrators
 * only, and it never overwrites the three live floor plans: those change only
 * through map replacement (staging), where they are checked first.
 * The real role rules (role-auth.mjs) are used; only sign-in is mocked.
 */
import { jest } from '@jest/globals';
import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';

jest.unstable_mockModule('../auth-middleware.mjs', () => ({
  validateToken: jest.fn(),
  createAuthResponse: jest.fn((statusCode, body) => ({ statusCode, body: JSON.stringify(body) })),
}));

const s3Mock = mockClient(S3Client);
const cfMock = mockClient(CloudFrontClient);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect id="A_1"/></svg>';

let handler, auth;
beforeAll(async () => {
  auth = await import('../auth-middleware.mjs');
  ({ handler } = await import('../uploadSvg.mjs'));
});

beforeEach(() => {
  s3Mock.reset();
  cfMock.reset();
  s3Mock.on(HeadObjectCommand).rejects(Object.assign(new Error('NotFound'), { name: 'NotFound' }));
  s3Mock.on(GetObjectCommand).resolves({});
  s3Mock.on(PutObjectCommand).resolves({});
  cfMock.on(CreateInvalidationCommand).resolves({});
});

function as(role) {
  auth.validateToken.mockResolvedValueOnce({ isValid: true, user: { username: `test-${role}`, role } });
}
function upload(filename, content = SVG) {
  return handler({ httpMethod: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ filename, content }) });
}
const writes = () => s3Mock.commandCalls(PutObjectCommand).length;

describe('direct map-file upload (#277)', () => {
  test('an editor is refused and nothing is written', async () => {
    as('editor');
    const res = await upload('legend.svg');
    expect(res.statusCode).toBe(403);
    expect(writes()).toBe(0);
  });

  test.each(['floor_0.svg', 'floor_1.svg', 'floor_2.svg', 'Floor_1.SVG'])(
    'an administrator cannot overwrite the live floor plan %s; it is refused and nothing is written',
    async (name) => {
      as('admin');
      const res = await upload(name);
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).error).toMatch(/replace/i);
      expect(writes()).toBe(0);
    }
  );

  test('an administrator can still upload another map file', async () => {
    as('admin');
    const res = await upload('legend.svg');
    expect(res.statusCode).toBe(200);
    const keys = s3Mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input.Key);
    expect(keys).toContain('maps/legend.svg');
  });
});
