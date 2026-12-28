import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { validateToken, createAuthResponse } from './auth-middleware.mjs';
import { checkPermission } from './role-auth.mjs';

import { notSetUpResponse, bucket } from './shared/environment.mjs';
const PREFIX = 'maps/';

const s3Client = new S3Client({});

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export const handler = async (event) => {
  // #283: refuse readably, before anything, when this copy is not fully set up.
  const notSetUp = notSetUpResponse();
  if (notSetUp) return notSetUp;
  // Handle preflight OPTIONS request
  if (event.httpMethod === 'OPTIONS' || event.requestContext?.http?.method === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: '',
    };
  }

  // The sign-in check runs inside the try so an unexpected failure there
  // (e.g. the signing-key lookup throws) still returns a CORS-bearing 500
  // instead of an uncaught error that API Gateway turns into a bare 502 (#43).
  try {
    // Validate token
    const authResult = await validateToken(event);
    if (!authResult.isValid) {
      return createAuthResponse(authResult.statusCode, { error: authResult.error });
    }

    // Check permission - editor role required
    const permResult = checkPermission(authResult.user, 'read');
    if (!permResult.allowed) {
      return createAuthResponse(403, { error: permResult.reason });
    }

    const command = new ListObjectsV2Command({
      Bucket: bucket(),
      Prefix: PREFIX,
    });

    const response = await s3Client.send(command);

    const files = (response.Contents || [])
      .filter((obj) => obj.Key.endsWith('.svg'))
      .map((obj) => ({
        name: obj.Key.replace(PREFIX, ''),
        size: obj.Size,
        lastModified: obj.LastModified.toISOString(),
      }));

    return {
      statusCode: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        success: true,
        files,
      }),
    };
  } catch (error) {
    console.error('Error listing SVG files:', error);

    return {
      statusCode: 500,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        success: false,
        error: error.message || 'Failed to list SVG files',
      }),
    };
  }
};
