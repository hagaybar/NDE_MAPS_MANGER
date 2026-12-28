import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { validateToken, createAuthResponse } from './auth-middleware.mjs';
import { checkPermission } from './role-auth.mjs';
import { findSvgSafetyProblems } from './shared/svg-safety.mjs';

import { notSetUpResponse, bucket, distributionId } from './shared/environment.mjs';
const PREFIX = 'maps/';
const VERSIONS_PREFIX = 'versions/maps/';
const LIVE_FLOOR_PLAN = /^floor_[0-2]\.svg$/i;

const s3Client = new S3Client({});
const cfClient = new CloudFrontClient({});

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

  // Administrators only (#277): the same permission the staging (map replacement)
  // routes require. Editors change maps through the Map Editor, not this upload.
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

    const { filename, content } = body;
    // Extract username from authenticated user token instead of body
    const username = authResult.user.username;

    // Validate required fields
    if (!filename || !content) {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'Missing required fields: filename and content are required',
        }),
      };
    }

    // Every floor plan passes the patron map's cleaning rule unchanged, or it
    // is refused before anything is written (#205).
    const problems = findSvgSafetyProblems(content);
    if (problems.length > 0) {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'The map file contains content that is not allowed in a floor plan',
          code: 'UNSAFE_SVG',
          problems,
        }),
      };
    }

    // Validate SVG content
    if (!content.includes('<svg')) {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: 'Invalid SVG content: must contain <svg tag',
        }),
      };
    }

    // Sanitize filename
    const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileKey = `${PREFIX}${sanitizedFilename}`;

    // The live floor plans change only through map replacement (staging), where
    // they are checked against the shelf table first (#277).
    if (LIVE_FLOOR_PLAN.test(sanitizedFilename)) {
      return {
        statusCode: 400,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          success: false,
          error: `${sanitizedFilename} is a live floor plan: use map replacement to change it`,
          code: 'LIVE_FLOOR_PLAN',
        }),
      };
    }

    // Check if file exists and backup if it does
    const exists = await fileExists(fileKey);
    if (exists) {
      const existingContent = await getFileContent(fileKey);
      const basename = sanitizedFilename.replace('.svg', '');
      const timestamp = generateTimestamp();
      const backupKey = `${VERSIONS_PREFIX}${basename}_${timestamp}_${username}.svg`;

      await s3Client.send(new PutObjectCommand({
        Bucket: bucket(),
        Key: backupKey,
        Body: existingContent,
        ContentType: 'image/svg+xml',
      }));
    }

    // Upload new file
    await s3Client.send(new PutObjectCommand({
      Bucket: bucket(),
      Key: fileKey,
      Body: content,
      ContentType: 'image/svg+xml',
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
        message: exists ? 'File updated successfully (backup created)' : 'File uploaded successfully',
        filename: sanitizedFilename,
      }),
    };
  } catch (error) {
    console.error('Error uploading SVG file:', error);

    return {
      statusCode: 500,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        success: false,
        error: error.message || 'Failed to upload SVG file',
      }),
    };
  }
};
