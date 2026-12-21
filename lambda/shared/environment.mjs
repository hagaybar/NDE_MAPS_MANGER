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
 *   primo-maps-sb-<name>  the practice copy
 *   primo-maps-<name>     the live app
 * where <name> is letters only (getCsv, putCsv...). Any other name, such as
 * primo-maps-sandbox-getCsv or primo-maps-SB-getCsv, or a copy whose values
 * are not all filled in, refuses to run. It never falls back to the live
 * values.
 *
 * Values are looked up when a function runs, not when this file loads.
 */

const COPIES = [
  {
    name: 'sandbox',
    pattern: /^primo-maps-sb-[A-Za-z]+$/,
    // Filled in when the practice copy is built (#282, part 4).
    bucket: '',
    distributionId: '',
    userPoolId: '',
  },
  {
    name: 'live',
    pattern: /^primo-maps-[A-Za-z]+$/,
    // An explicit COGNITO_USER_POOL_ID on a live function still wins, as before.
    poolOverride: true,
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
  const copy = COPIES.find((c) => c.pattern.test(fn));
  if (!copy) throw notSetUp(`unknown function name "${fn}"`);
  return copy;
}

function setting(name) {
  const copy = currentCopy();
  const value = copy[name];
  if (!value) throw notSetUp(`no ${name} for the ${copy.name} copy`);
  return value;
}

/**
 * Called first in every handler: refuses before any read or write unless this
 * copy has all its values, so a half-filled copy never fails halfway through.
 */
export function requireCopy() {
  setting('bucket');
  setting('distributionId');
  setting('userPoolId');
}

/** The storage (S3) bucket of this copy. */
export const bucket = () => setting('bucket');
/** The cache (CloudFront) distribution id of this copy. */
export const distributionId = () => setting('distributionId');
/**
 * The login (Cognito) user-pool id of this copy. On the live copy only, an
 * explicit COGNITO_USER_POOL_ID setting still wins, as before #283; the
 * practice copy ignores it, so a setting copied from a live function cannot
 * point it at the live pool.
 */
export function userPoolId() {
  const copy = currentCopy();
  if (copy.poolOverride && process.env.COGNITO_USER_POOL_ID) return process.env.COGNITO_USER_POOL_ID;
  return setting('userPoolId');
}

/** For tests only. */
export const __test = { COPIES };
