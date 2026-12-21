import { validateToken, createAuthResponse } from './auth-middleware.mjs';
import { checkPermission } from './role-auth.mjs';
import { readMeta } from './shared/staging-meta.mjs';


import { notSetUpResponse, bucket } from './shared/environment.mjs';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export const handler = async (event) => {
  // #283: refuse readably, before anything, when this copy is not fully set up.
  const notSetUp = notSetUpResponse();
  if (notSetUp) return notSetUp;
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  // Top-level catch: any unexpected failure returns a CORS-bearing 500 JSON
  // instead of an uncaught error that API Gateway turns into a bare 502 (#43).
  try {
    const authResult = await validateToken(event);
    if (!authResult.isValid) return createAuthResponse(401, { error: 'Invalid token' }, CORS_HEADERS);
    const perm = checkPermission(authResult.user, 'delete');
    if (!perm.allowed) return createAuthResponse(403, { error: 'Admin role required' }, CORS_HEADERS);

    const meta = await readMeta(bucket());
    return createAuthResponse(200, meta, CORS_HEADERS);
  } catch (error) {
    console.error('getStagingStatus failed:', error);
    return createAuthResponse(500, { error: error?.message || 'Failed to read staging status' });
  }
};
