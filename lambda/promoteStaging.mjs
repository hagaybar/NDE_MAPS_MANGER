import { S3Client, GetObjectCommand, PutObjectCommand, CopyObjectCommand, DeleteObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { validateToken, createAuthResponse } from './auth-middleware.mjs';
import { checkPermission } from './role-auth.mjs';
import { parseSvg } from './shared/svg-shelves.mjs';
import { findSvgSafetyProblems } from './shared/svg-safety.mjs';
import { stampShelfUids } from './shared/stamp-shelf-uids.mjs';
import { validateBundle } from './shared/validateBundle.mjs';
import { readMeta, releaseLock } from './shared/staging-meta.mjs';
import { parseCsvContent } from './range-validation.mjs';

import { notSetUpResponse, bucket, distributionId } from './shared/environment.mjs';
const s3 = new S3Client({ region: 'us-east-1' });
const cloudfront = new CloudFrontClient({ region: 'us-east-1' });
const MAX_VERSIONS = 20;

// Map filename extension -> Content-Type for backup writes. Mirrors the
// values used by the legacy single-file save Lambdas (putCsv/uploadSvg).
const CONTENT_TYPE_BY_EXT = {
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export const handler = async (event) => {
  // #283: refuse readably, before anything, when this copy is not fully set up.
  const notSetUp = notSetUpResponse();
  if (notSetUp) return notSetUp;
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  const authResult = await validateToken(event);
  if (!authResult.isValid) return createAuthResponse(401, { error: 'Invalid token' }, CORS_HEADERS);
  const perm = checkPermission(authResult.user, 'delete');
  if (!perm.allowed) return createAuthResponse(403, { error: 'Admin role required' }, CORS_HEADERS);

  const user = authResult.user.sub;
  const meta = await readMeta(bucket());
  if (!meta.locked) {
    return createAuthResponse(409, { error: 'No staging area is currently active' }, CORS_HEADERS);
  }
  if (meta.owner !== user) {
    return createAuthResponse(423, { error: `Staging is owned by ${meta.owner}`, heldBy: meta.owner }, CORS_HEADERS);
  }

  // Safety gate (#205): every staged floor plan must pass the patron map's
  // cleaning rule unchanged, before anything is copied live. This also catches
  // files staged before the rule existed. Refusing keeps staging and its lock,
  // like the bundle check below, so the admin can replace or discard the file.
  const unsafe = [];
  for (const file of meta.files || []) {
    if (!isFloorSvgKey(file)) continue;
    let resp;
    try {
      resp = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: `staging/${file}` }));
    } catch (err) {
      // A listed file whose staged copy is gone is handled as before this
      // check (the steps below fall back to the live copy); not a crash.
      if (err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) continue;
      throw err;
    }
    const problems = findSvgSafetyProblems(await streamToString(resp.Body));
    if (problems.length > 0) unsafe.push({ file, problems });
  }
  if (unsafe.length > 0) {
    return createAuthResponse(422, {
      error: 'A staged map file contains content that is not allowed in a floor plan',
      code: 'UNSAFE_SVG',
      files: unsafe.map((u) => u.file),
      problems: unsafe.flatMap((u) => u.problems),
    }, CORS_HEADERS);
  }

  // Re-validate as final gate
  const svgShelfIdsByFloor = {};
  for (const floor of [0, 1, 2]) {
    const svg = await fetchObjectOrFallback(`staging/maps/floor_${floor}.svg`, `maps/floor_${floor}.svg`);
    const { shelves } = parseSvg(svg);
    svgShelfIdsByFloor[floor] = new Set(shelves);
  }
  const csvString = await fetchObjectOrFallback('staging/data/mapping.csv', 'data/mapping.csv');
  const { rows } = parseCsvContent(csvString);
  const csvRowsForValidation = rows.map((row, idx) => ({
    rowIndex: idx,
    svgCode: String(row.svgCode || ''),
    // Raw floor — validateBundle rejects a blank floor instead of coercing it
    // to 0 (#88), so a blank-floor bundle can never be promoted to production.
    floor: row.floor,
  }));
  const result = validateBundle(csvRowsForValidation, svgShelfIdsByFloor);
  if (!result.ok) {
    return createAuthResponse(422, {
      error: 'Bundle invariant violation at promote time (production changed during staging)',
      errors: result.errors,
    }, CORS_HEADERS);
  }

  // Build sanitized username for backup filenames. Mirrors putCsv.mjs
  // convention: prefer email, fall back to username, then 'unknown'. Sanitize
  // with the same regex so the filename matches the existing versions/ scheme.
  const userIdentifier =
    authResult.user.email || authResult.user.username || 'unknown';
  const sanitizedUsername = userIdentifier.replace(/[^a-zA-Z0-9_@.-]/g, '_');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  // Copy staged files to production. Before each copy, back up the current
  // production object to versions/<dir>/<base>_<ts>_<user>.<ext>. This makes
  // promote symmetrical with putCsv/uploadSvg so a destructive promote is
  // recoverable via the Versions tab (see issue #60).
  const promotedVersions = {};
  const cdnPaths = [];
  const backedUpPrefixes = new Set();
  // #89: a promote that touches >1 file must be all-or-nothing. We record how to
  // undo each file that successfully lands so that if a LATER file's write fails
  // we can restore production to its pre-promote state (no half-promoted bundle).
  const rollbackActions = [];
  for (const file of meta.files || []) {
    const stagedKey = `staging/${file}`;
    const prodKey = file;

    // Step A: read the current production file and write it to versions/.
    // First-time promotes (prodKey absent) skip backup and proceed with copy.
    //
    // `restorePlan` captures how to revert THIS file if a later file fails:
    //   { kind: 'copy', from }   restore prior bytes from the backup we just made
    //   { kind: 'delete' }       first-ever promote (no prior) → delete the new object
    //   { kind: 'unrecoverable' } no clean backup (unknown ext / backup read error)
    const versionInfo = buildVersionKey(prodKey, timestamp, sanitizedUsername);
    let restorePlan = { kind: 'unrecoverable' };
    if (versionInfo) {
      try {
        const currentResp = await s3.send(new GetObjectCommand({
          Bucket: bucket(),
          Key: prodKey,
        }));
        const currentBytes = await streamToBuffer(currentResp.Body);
        await s3.send(new PutObjectCommand({
          Bucket: bucket(),
          Key: versionInfo.key,
          Body: currentBytes,
          ContentType: versionInfo.contentType,
        }));
        backedUpPrefixes.add(versionInfo.listPrefix);
        restorePlan = { kind: 'copy', from: versionInfo.key };
        console.log(`Backed up ${prodKey} -> ${versionInfo.key}`);
      } catch (err) {
        if (err.name === 'NoSuchKey' || err.Code === 'NoSuchKey') {
          restorePlan = { kind: 'delete' };
          console.log(`No prior production object at ${prodKey}; skipping backup (first promote).`);
        } else {
          // We still overwrite (legacy behavior) but cannot cleanly restore this
          // one if a later file fails — surfaced in the rollback report.
          restorePlan = { kind: 'unrecoverable' };
          console.error(`Failed to back up ${prodKey} before promote:`, err);
        }
      }
    }

    // Step B: write the staged file to production.
    //
    // SVG map files (maps/floor_N.svg) are read, stamped with a stable
    // data-shelf-uid on every shelf that lacks one (idempotent — see #68), and
    // PutObject'd to the prod key. The uid is rename-detection ground truth and
    // must be present in the bytes that land in production, so a server-side
    // CopyObject (which would copy the un-stamped staged bytes) is not enough.
    //
    // Non-SVG files (data/mapping.csv) keep the cheap server-side copy path.
    try {
      if (isFloorSvgKey(prodKey)) {
        const stagedResp = await s3.send(new GetObjectCommand({
          Bucket: bucket(),
          Key: stagedKey,
        }));
        const stagedSvg = await streamToString(stagedResp.Body);
        const stampedSvg = stampShelfUids(stagedSvg);
        await s3.send(new PutObjectCommand({
          Bucket: bucket(),
          Key: prodKey,
          Body: stampedSvg,
          ContentType: 'image/svg+xml',
        }));
      } else {
        await s3.send(new CopyObjectCommand({
          Bucket: bucket(),
          Key: prodKey,
          CopySource: `${bucket()}/${stagedKey}`,
        }));
      }
      promotedVersions[file] = 'updated';
      cdnPaths.push(`/${prodKey}`);
      rollbackActions.push({ prodKey, restorePlan });
    } catch (err) {
      // #89: this file's write failed AFTER earlier files in meta.files may have
      // already landed in production. Roll those back so production is never left
      // serving a mismatched CSV/SVG bundle. The staging lock is intentionally
      // left held so the owner can retry the promote.
      console.error(`Promote failed at ${prodKey}:`, err);
      const rollback = await rollbackPromotedFiles(rollbackActions);
      const allRestored = rollback.every((r) => r.restored);
      return createAuthResponse(500, {
        error: allRestored
          ? 'Promote failed mid-copy; production was rolled back to its pre-promote state.'
          : 'Promote failed mid-copy and rollback was incomplete; production may be inconsistent — check the Versions tab / S3 version history.',
        recovery: allRestored ? 'rolled-back' : 'rollback-incomplete',
        failedFile: prodKey,
        promoted: promotedVersions,
        rollback,
      }, CORS_HEADERS);
    }
  }

  // Retention: prune oldest backups beyond MAX_VERSIONS for each file we
  // actually backed up. Mirrors putCsv's policy so the Versions tab caps at 20.
  for (const prefix of backedUpPrefixes) {
    try {
      const listResp = await s3.send(new ListObjectsV2Command({
        Bucket: bucket(),
        Prefix: prefix,
      }));
      if (listResp.Contents && listResp.Contents.length > MAX_VERSIONS) {
        const sorted = listResp.Contents.sort(
          (a, b) => new Date(b.LastModified) - new Date(a.LastModified)
        );
        const toDelete = sorted.slice(MAX_VERSIONS);
        if (toDelete.length > 0) {
          await s3.send(new DeleteObjectsCommand({
            Bucket: bucket(),
            Delete: {
              Objects: toDelete.map(obj => ({ Key: obj.Key })),
              Quiet: true,
            },
          }));
          console.log(`Pruned ${toDelete.length} old versions under ${prefix}`);
        }
      }
    } catch (err) {
      // Retention failure must not block promote.
      console.error(`Retention pruning failed for prefix ${prefix}:`, err);
    }
  }

  // Invalidate CloudFront
  if (cdnPaths.length > 0) {
    await cloudfront.send(new CreateInvalidationCommand({
      DistributionId: distributionId(),
      InvalidationBatch: {
        CallerReference: `promote-${Date.now()}`,
        Paths: { Quantity: cdnPaths.length, Items: cdnPaths },
      },
    }));
  }

  // Clear staging objects + release lock
  for (const file of meta.files || []) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key: `staging/${file}` })).catch(() => {});
  }
  await releaseLock(bucket());

  return createAuthResponse(200, {
    ok: true,
    promotedVersions,
  }, CORS_HEADERS);
};

/**
 * Undo already-promoted production objects after a mid-loop write failure (#89),
 * restoring production to its pre-promote state. Restores in reverse order of
 * promotion. Each action carries a `restorePlan`:
 *   - { kind: 'copy', from }   server-side copy the just-made versions/ backup
 *                              back over the production key (restore prior bytes)
 *   - { kind: 'delete' }       remove a first-ever-promoted object (no prior)
 *   - { kind: 'unrecoverable' } no clean backup existed — cannot restore
 *
 * Never throws: a failed restore is reported (restored:false) so the caller can
 * signal `rollback-incomplete` rather than masking it.
 *
 * @param {Array<{prodKey: string, restorePlan: object}>} actions
 * @returns {Promise<Array<{prodKey: string, restored: boolean, method: string, error?: string}>>}
 */
async function rollbackPromotedFiles(actions) {
  const results = [];
  for (let i = actions.length - 1; i >= 0; i--) {
    const { prodKey, restorePlan } = actions[i];
    try {
      if (restorePlan.kind === 'copy') {
        await s3.send(new CopyObjectCommand({
          Bucket: bucket(),
          Key: prodKey,
          CopySource: `${bucket()}/${restorePlan.from}`,
        }));
        console.log(`Rolled back ${prodKey} from ${restorePlan.from}`);
        results.push({ prodKey, restored: true, method: 'restore' });
      } else if (restorePlan.kind === 'delete') {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key: prodKey }));
        console.log(`Rolled back ${prodKey} by deleting first-promote object`);
        results.push({ prodKey, restored: true, method: 'delete' });
      } else {
        console.error(`Cannot roll back ${prodKey}: no clean backup was made`);
        results.push({ prodKey, restored: false, method: 'none' });
      }
    } catch (err) {
      console.error(`Rollback failed for ${prodKey}:`, err);
      results.push({ prodKey, restored: false, method: restorePlan.kind, error: err.message });
    }
  }
  return results;
}

/**
 * True for production keys of the form `maps/floor_<N>.svg` — the SVG map files
 * that get stamped with data-shelf-uid on promote. Any other key (e.g.
 * data/mapping.csv) uses the plain server-side copy path.
 * @param {string} key
 * @returns {boolean}
 */
function isFloorSvgKey(key) {
  return /^maps\/floor_\d+\.svg$/.test(key);
}

async function fetchObjectOrFallback(primaryKey, fallbackKey) {
  try {
    const resp = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: primaryKey }));
    return await streamToString(resp.Body);
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.Code === 'NoSuchKey') {
      const resp = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: fallbackKey }));
      return await streamToString(resp.Body);
    }
    throw err;
  }
}

async function streamToString(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf-8');
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * Build the version-backup S3 key and list-prefix for a given production file.
 *
 * Returns null if the file's extension is not in the known set (defensive: the
 * staging system only ever promotes .csv/.svg today, but if a future caller
 * adds something unknown we skip backup rather than write an untyped object).
 *
 * @param {string} prodKey   e.g. "maps/floor_0.svg" or "data/mapping.csv"
 * @param {string} timestamp ISO timestamp with `[:.]` replaced by `-`
 * @param {string} sanitizedUsername
 * @returns {{key: string, listPrefix: string, contentType: string} | null}
 */
function buildVersionKey(prodKey, timestamp, sanitizedUsername) {
  const lastSlash = prodKey.lastIndexOf('/');
  const dir = lastSlash >= 0 ? prodKey.slice(0, lastSlash) : '';
  const filename = lastSlash >= 0 ? prodKey.slice(lastSlash + 1) : prodKey;
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return null;
  const base = filename.slice(0, dot);
  const ext = filename.slice(dot); // includes leading "."
  const contentType = CONTENT_TYPE_BY_EXT[ext];
  if (!contentType) return null;
  const listPrefix = `versions/${dir}/${base}_`;
  const key = `${listPrefix}${timestamp}_${sanitizedUsername}${ext}`;
  return { key, listPrefix, contentType };
}
