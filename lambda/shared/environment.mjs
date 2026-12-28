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
 * where <name> is exactly one of the real server functions (FUNCTIONS). Any
 * other name, such as primo-maps-sandbox-getCsv or primo-maps-sbGetCsv, or a
 * copy whose values are not all filled in, refuses to run. It never falls back to the live
 * values.
 *
 * Values are looked up when a function runs, not when this file loads.
 */

/** The real server functions. A test keeps this list equal to the folder. */
const FUNCTIONS = new Set([
  'applyReconcileToStaging', 'clearStaging', 'createUser', 'deleteSvg', 'deleteUser',
  'getCsv', 'getStagingStatus', 'getVersion', 'listSvg', 'listUsers',
  'listVersionsCsv', 'listVersionsSvg', 'promoteStaging', 'putCsv', 'resetUserPassword',
  'restoreVersion', 'updateUser', 'uploadStagingSvg', 'uploadSvg', 'validateStaging',
]);

const COPIES = [
  {
    name: 'sandbox',
    prefix: 'primo-maps-sb-',
    // As printed by scripts/sandbox/build-sandbox.sh on 2026-12-22 (#297).
    bucket: 'primo-maps-sb-assets-d5b878',
    distributionId: 'E1LHAKZFOYO26Y',
    userPoolId: 'us-east-1_cDZkm6PO3',
  },
  {
    name: 'live',
    prefix: 'primo-maps-',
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
  // Exact names only: the prefix followed by one of the real function names.
  const copy = COPIES.find((c) => fn.startsWith(c.prefix) && FUNCTIONS.has(fn.slice(c.prefix.length)));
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
 * Called first in every handler, before any read or write. Returns null when
 * this copy has all its values; otherwise a readable 500 reply with the CORS
 * header (not a crash, which the browser would see as a network error), so a
 * half-filled copy never fails halfway through.
 */
export function notSetUpResponse() {
  try {
    setting('bucket');
    setting('distributionId');
    setting('userPoolId');
    return null;
  } catch (err) {
    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      },
      body: JSON.stringify({ success: false, error: err.message }),
    };
  }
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
export const __test = { COPIES, FUNCTIONS };
