import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { validateToken, createAuthResponse } from './auth-middleware.mjs';
import { checkPermission } from './role-auth.mjs';

import { notSetUpResponse, bucket, distributionId } from './shared/environment.mjs';
const PREFIX = 'maps/';
const VERSIONS_PREFIX = 'versions/maps/';

const s3Client = new S3Client({});
const cfClient = new CloudFrontClient({});

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const generateTimestamp = () => {
  const now = new Date();
  return now.toISOString().replace(/[-:T]/g, '').split('.')[0];
};

const fileExists = async (key) => {
  try {
    await s3Client.send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return true;
  } catch (error) {
    if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
      return false;
    }
    throw error;
  }
};

const getFileContent = async (key) => {
  const response = await s3Client.send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return await response.Body.transformToString();
};

const invalidateCloudFront = async (path) => {
  const command = new CreateInvalidationCommand({
    DistributionId: distributionId(),
    InvalidationBatch: {
      CallerReference: `invalidation-${Date.now()}`,
      Paths: {
        Quantity: 1,
        Items: [path],
      },
    },
  });
  await cfClient.send(command);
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

  // Validate token
  const authResult = await validateToken(event);
  if (!authResult.isValid) {
    return createAuthResponse(authResult.statusCode, { error: authResult.error });
  }

  // Check permission - admin role required for delete operations
  const permResult = checkPermission(authResult.user, 'delete');
  if (!permResult.allowed) {
    return createAuthResponse(403, { error: permResult.reason });
  }

  try {
    // Parse request body
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'Invalid JSON in request body',
        }),
      };
    }

    const { filename } = body;
    // Extract username from authenticated user token instead of body
    const username = authResult.user.username;

    // Validate required fields
    if (!filename) {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'Missing required field: filename is required',
        }),
      };
    }

    // Sanitize filename
    const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileKey = `${PREFIX}${sanitizedFilename}`;

    // Check if file exists
    const exists = await fileExists(fileKey);
    if (!exists) {
      return {
        statusCode: 404,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'File not found',
        }),
      };
    }

    // Backup the file before deletion
    const existingContent = await getFileContent(fileKey);
    const basename = sanitizedFilename.replace('.svg', '');
    const timestamp = generateTimestamp();
    const backupKey = `${VERSIONS_PREFIX}${basename}_${timestamp}_${username}_deleted.svg`;

    await s3Client.send(new PutObjectCommand({
      Bucket: bucket(),
      Key: backupKey,
      Body: existingContent,
      ContentType: 'image/svg+xml',
    }));

    // Delete the file
    await s3Client.send(new DeleteObjectCommand({
      Bucket: bucket(),
      Key: fileKey,
    }));

    // Invalidate CloudFront cache
    await invalidateCloudFront(`/${fileKey}`);

    return {
      statusCode: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        success: true,
        message: 'File deleted successfully (backup created)',
        filename: sanitizedFilename,
        backupKey,
      }),
    };
  } catch (error) {
    console.error('Error deleting SVG file:', error);

    return {
      statusCode: 500,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        success: false,
        error: error.message || 'Failed to delete SVG file',
      }),
    };
  }
};
