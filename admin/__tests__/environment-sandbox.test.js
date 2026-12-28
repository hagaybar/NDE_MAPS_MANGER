/**
 * @jest-environment jsdom
 *
 * Issue #297 (umbrella #282): the staff app opened at the practice copy's
 * (sandbox's) address uses the sandbox's server, logins and public address and
 * shows the SANDBOX banner; neither copy ever uses a value of the other.
 *
 * Boundaries: what the settings module answers for an address, and the page.
 */
import { resolveCopy, applyEnvironment } from '../environment.js';

const SANDBOX_HOST = 'd29ni316d51tfx.cloudfront.net';
const LIVE_HOST = 'd3h8i7y9p8lyw7.cloudfront.net';
const SANDBOX = {
  name: 'sandbox',
  sandbox: true,
  apiEndpoint: 'https://cuet88qayf.execute-api.us-east-1.amazonaws.com/prod',
  publicUrl: 'https://d29ni316d51tfx.cloudfront.net',
  userPoolId: 'us-east-1_cDZkm6PO3',
  clientId: '1bpin3ckavbnbjoim2nphvbvpi',
  hostedUiDomain: 'https://primo-maps-sb-auth-d5b878.auth.us-east-1.amazoncognito.com',
  redirectUri: 'https://d29ni316d51tfx.cloudfront.net/admin/index.html',
};
const LIVE = {
  name: 'live',
  sandbox: false,
  apiEndpoint: 'https://tt3xt4tr09.execute-api.us-east-1.amazonaws.com/prod',
  publicUrl: 'https://d3h8i7y9p8lyw7.cloudfront.net',
  userPoolId: 'us-east-1_g9q5cPhVg',
  clientId: '2m6raenl0h66uvb8se2crnqibu',
  hostedUiDomain: 'https://primo-maps-auth.auth.us-east-1.amazoncognito.com',
  redirectUri: 'https://d3h8i7y9p8lyw7.cloudfront.net/admin/index.html',
};

describe('the sandbox and live each use only their own values (#297)', () => {
  test('the sandbox address gets exactly the sandbox values', () => {
    expect(resolveCopy(SANDBOX_HOST)).toEqual(SANDBOX);
  });

  test('the live address still gets exactly the live values', () => {
    expect(resolveCopy(LIVE_HOST)).toEqual(LIVE);
  });

  test.each([[`evil-${SANDBOX_HOST}`], [`${SANDBOX_HOST}.example.org`]])(
    'an address that only resembles the sandbox (%s) is not set up', (host) => {
      expect(resolveCopy(host)).toBeNull();
    });

  test('opened at the sandbox address, the app starts under the SANDBOX banner', () => {
    document.body.innerHTML = '<div id="app">the app</div>';
    expect(applyEnvironment(document, resolveCopy(SANDBOX_HOST))).toBe(true);
    expect(document.getElementById('sandbox-banner').textContent).toContain('SANDBOX');
    expect(document.getElementById('app')).not.toBeNull();
  });
});
