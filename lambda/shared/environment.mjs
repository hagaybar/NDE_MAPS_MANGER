/**
 * Which copy of the app this server function belongs to, and its AWS names
 * (#283, part 1 of #282: the practice copy).
 *
 * The ONLY place the live storage bucket, cache (CloudFront) id and login-pool
 * id are written. A test fails if they appear in any other server file.
 *
 * The copy is chosen by the function's own name, which AWS always sets
 * (AWS_LAMBDA_FUNCTION_NAME), so nothing has to be configured on the live
 * functions:
 *   primo-maps-sb-<name>  the practice copy (checked first: it also starts
 *                         with "primo-maps-")
 *   primo-maps-<name>     the live app
 * Any other name, or a copy whose values are not filled in yet, refuses to run.
 * It never falls back to the live values.
 *
 * Values are looked up when a function runs, not when this file loads.
 */

const COPIES = [
  {
    name: 'sandbox',
    prefix: 'primo-maps-sb-',
    // Filled in when the practice copy is built (#282, part 4).
    bucket: '',
    distributionId: '',
    userPoolId: '',
  },
  {
    name: 'live',
    prefix: 'primo-maps-',
    bucket: 'tau-cenlib-primo-assets-hagay-3602',
    distributionId: 'E5SR0E5GM5GSB',
    userPoolId: 'us-east-1_g9q5cPhVg',
  },
];

function notSetUp(detail) {
  return new Error(`This copy of the server is not set up: ${detail}`);
}

/** The copy this function belongs to; throws when it cannot tell. */
export function currentCopy() {
  const fn = process.env.AWS_LAMBDA_FUNCTION_NAME || '';
  // Longest prefix first, so primo-maps-sb- is never read as live.
  const copy = [...COPIES]
    .sort((a, b) => b.prefix.length - a.prefix.length)
    .find((c) => fn.startsWith(c.prefix) && fn.length > c.prefix.length);
  if (!copy) throw notSetUp(`unknown function name "${fn}"`);
  return copy;
}

function setting(key) {
  const copy = currentCopy();
  const value = copy[key];
  if (!value) throw notSetUp(`no ${key} for the ${copy.name} copy`);
  return value;
}

/** The storage (S3) bucket of this copy. */
export const bucket = () => setting('bucket');
/** The cache (CloudFront) distribution id of this copy. */
export const distributionId = () => setting('distributionId');
/**
 * The login (Cognito) user-pool id of this copy. An explicit
 * COGNITO_USER_POOL_ID setting on the function still wins, as before #283.
 */
export const userPoolId = () => process.env.COGNITO_USER_POOL_ID || setting('userPoolId');
