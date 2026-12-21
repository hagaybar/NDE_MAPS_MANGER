> **Status:** Current · 2026-12-21 · from this repo and the owner's read-only export of the live
> setup (`scripts/sandbox/export-live-setup.sh`, run 2026-12-21; issue 289). Part 2 of issue 282.

# Blueprint of the live setup

What the live Primo Maps setup in Amazon is made of, written for whoever builds the practice copy
(sandbox). Every item says what it is, its settings, and why it matters. Each item says what the
copy should do: **copy as is**, **copy, changed**, or **leave out**.

No Amazon account number, permission-policy text or secret is written here. The raw export is kept
in the owner's private repo.

## The pieces, in one view

- **Storage** (S3 bucket `tau-cenlib-primo-assets-hagay-3602`): the shelf table, the three floor
  plans, saved versions, a map replacement in progress, the staff app's own files.
- **Cache and public address** (CloudFront distribution `E5SR0E5GM5GSB`, address
  `d3h8i7y9p8lyw7.cloudfront.net`): serves the public files to the patron map in Primo, and the
  staff app.
- **Server address** (API Gateway REST API `tt3xt4tr09`, named `PrimoMapsAdmin`, stage `prod`):
  the 19 routes the staff app calls.
- **Server functions** (Lambda, 20 functions named `primo-maps-<name>`): do the reading and
  writing.
- **Permission role** (IAM role `primo-maps-lambda-role`): what the server functions may touch.
- **Logins** (Cognito user pool `primo-maps-users`, `us-east-1_g9q5cPhVg`, sign-in page
  `primo-maps-auth`): staff accounts and their roles.
- **Deploy tool settings** (the broker's entry for this repo): where deploys go.
- **The patron map** (Primo add-on in TAU_customModule): reads the public files.

## Storage

- **Folders today:** `data/` (the shelf table), `maps/` (the floor plans), `versions/` (saved
  versions), `admin/` (the staff app), `_deploy-backups/` (the deploy tool's backups), `public/`.
  `staging/` appears only while a map replacement is in progress.
- **Who may read what** (bucket policy, four rules):
  - `data/*` and `maps/*`: anyone, directly from storage as well as through the cache. The block on
    public access is switched off for this.
  - `admin/*` and `mockups/*`: the cache only, and only this cache.
  - Everything else (`versions/`, `staging/`, `_deploy-backups/`, `public/`): the server functions
    only.
  - **Copy, changed:** same rules on the copy's bucket, naming the copy's cache. `mockups/` has no
    folder today; leave it out.
- **No CORS rule on the bucket, on purpose** (confirmed: none set). The cache adds the CORS
  headers. A CORS rule on the bucket caused the 2026-07-08 outage: the cache froze one site's
  permission and served it to everyone. **Copy as is: none.**
- **Lifecycle:** objects under `staging/` are deleted after 7 days (`expire-staging-after-7-days`).
  **Copy as is.**
- **Versioning:** never switched on. The app keeps its own saved versions under `versions/`.
  **Copy as is: off.**
- **Encryption:** Amazon-managed (AES256). **Ownership:** bucket owner owns everything (ACLs off).
  **Copy as is.**

## Cache and public address

- **One origin:** the storage bucket, reached through Origin Access Control (signs every request).
- **One behaviour for every path:** HTTPS only (HTTP is redirected); methods GET, HEAD, OPTIONS
  (GET and HEAD cached); compression on.
- **Cache policy:** `Managed-CachingOptimized`: the cache key is the path only. Safe only because
  the CORS answer is the same `*` for everyone.
- **Response headers policy:** `Managed-CORS-With-Preflight`. It adds
  `Access-Control-Allow-Origin: *`, which lets the patron map in Primo read the files (checked
  2026-12-21 on the shelf table and a floor plan).
- **No** default root object, custom error pages, custom domain, edge functions or access logs.
  Amazon's default certificate. A web firewall is attached (the one CloudFront offers to create).
- **Freshness:** the server functions clear the cache after every write to the public files. The
  staff app also asks for the four public files with `no-cache`.
- **Copy, changed:** a new cache in front of the copy's bucket, with the same two policies and the
  same behaviour. The firewall is optional for a practice copy.

## Server address

- **Type:** REST API, regional, one stage `prod` (no stage settings, no caching, no tracing).
- **Every route passes the request whole to its function** ("proxy" integration). Every route
  also has an OPTIONS method answered by the server address itself, with
  `Access-Control-Allow-Origin: *`.
- **Sign-in check:** done inside each function, against the login pool. A login-pool check
  (`CognitoAuthorizer`) exists on the server address but no route uses it. **Copy, changed:** the
  copy does not need it.
- **Error replies have no CORS header.** The `DEFAULT_5XX` and `INTEGRATION_TIMEOUT` replies are at
  their defaults. The repo's infrastructure document says the issue 43 setting is applied; the
  export shows it is not. Until it is, a crashed or slow function shows in the browser as a CORS
  error. **Copy, changed:** set the CORS header on the copy from the start.
- **Routes** (confirmed; each function may be called only by its own route):

  | Route | Methods | Function |
  |---|---|---|
  | `/api/csv` | GET, PUT | getCsv, putCsv |
  | `/api/svg` | GET, POST, DELETE | listSvg, uploadSvg, deleteSvg |
  | `/api/versions/csv` | GET | listVersionsCsv |
  | `/api/versions/svg` | GET | listVersionsSvg |
  | `/api/versions/csv/{versionId}` | GET | getVersion |
  | `/api/versions/csv/{versionId}/restore` | POST | restoreVersion |
  | `/api/users` | GET, POST | listUsers, createUser |
  | `/api/users/{username}` | PUT, DELETE | updateUser, deleteUser |
  | `/api/users/{username}/reset-password` | POST | resetUserPassword |
  | `/api/staging/upload` | POST | uploadStagingSvg |
  | `/api/staging/validate` | POST | validateStaging |
  | `/api/staging/reconcile` | POST | applyReconcileToStaging |
  | `/api/staging/promote` | POST | promoteStaging |
  | `/api/staging/clear` | POST | clearStaging |
  | `/api/staging/status` | GET | getStagingStatus |

  **Copy as is**, pointing at the `primo-maps-sb-<name>` functions.

## Server functions

- **Names:** `primo-maps-<name>` for the 20 functions in `lambda/`. Since issue 283 the copy's
  functions must be named `primo-maps-sb-<name>`, with exactly the same 20 names; any other name
  refuses to run.
- **All 20:** Node.js 20, x86_64, a zip package, no layers, handler `<name>.handler`, the shared
  role. Memory 128 MB, except the five login-account functions and restoreVersion (256 MB). Time
  limit 30 seconds, except getCsv, listSvg, uploadSvg and deleteSvg (10 seconds). **Copy as is.**
- **Settings on the functions:**
  - `COGNITO_CLIENT_ID`, on all 20: the staff app's login app id. Used to check that a sign-in
    token was issued for this app; if missing, that check is silently skipped. **Copy, changed:**
    the copy's login app id, on all 20.
  - `COGNITO_USER_POOL_ID`, on the five login-account functions: the live pool. **Leave out:** the
    copy's functions ignore it (issue 283).
  - `BUNDLE_INVARIANT_ENABLED=true`, on putCsv: a save whose shelf code is not on its floor's plan
    is refused (HTTP 422). **Copy as is.**
  - `S3_BUCKET` (getVersion, listVersionsCsv, listVersionsSvg, restoreVersion) and
    `CLOUDFRONT_DISTRIBUTION_ID` (restoreVersion): left over from older code; the code no longer
    reads them. **Leave out.**
- **Logs:** each function writes to `/aws/lambda/primo-maps-<name>`, kept forever (no retention
  set). **Copy, changed:** a short retention, for example 30 days.

## Permission role

- All 20 functions share `primo-maps-lambda-role`: Amazon's `AmazonS3FullAccess`,
  `CloudFrontFullAccess` and `AWSLambdaBasicExecutionRole`, plus one inline policy allowing nine
  account actions (create, delete, disable, enable, get, reset and set password, update, list) on
  the live login pool only.
- **This is broader than needed: the live functions may touch any bucket and any cache in the
  account.** **Copy, changed:** the copy gets its own role, allowed only the copy's bucket, the
  copy's cache and the copy's login pool, so a mistake there cannot reach live. Narrowing the live
  role is a later, separate issue (owner's choice, issue 282).

## Logins

- **Pool:** `primo-maps-users`. Staff sign in with their email; accounts are created by an admin
  only (no self sign-up); a new account's temporary password lasts 7 days. Passwords: at least 8
  characters with a number. No second factor. Recovery by verified email; emails are sent by
  Amazon's default sender. No triggers, no groups: each account's role is in `custom:role`
  (`admin` or `editor`) and an editor's ranges in `custom:allowedRanges`. Deletion protection off.
- **Sign-in page:** `https://primo-maps-auth.auth.us-east-1.amazoncognito.com`, scopes
  `openid email profile`, the "code" sign-in flow, refresh tokens valid 30 days.
- **Two login apps:**
  - `primo-maps-spa-client`: the one the staff app uses. Return addresses
    `https://d3h8i7y9p8lyw7.cloudfront.net/admin/index.html` and `http://localhost:8080/`.
  - `primo-maps-web-client`: the same settings with return address `.../admin/`. Nothing in the
    repo uses it.
- **Copy, changed:** its own pool, one login app, its own sign-in page name, same settings, with
  return addresses on the copy's address only. Test accounts only; staff accounts are never
  copied. Deletion protection may stay off.

## Deploy tool settings

The broker's entry for this repo names the bucket, the cache id, the function prefix
`primo-maps-`, the 20 functions, and the test commands it runs before every deploy. **Copy,
changed:** a second entry for the copy (part 5 of issue 282), proposed by the agent and approved by
the owner.

## The patron map

The Primo add-on reads `https://d3h8i7y9p8lyw7.cloudfront.net/data/mapping.csv` and
`/maps/floor_N.svg`. **Copy, changed:** a separate add-on build for the Primo sandbox NDE view
(`https://tau-psb.primo.exlibrisgroup.com/nde/home?vid=972TAU_INST:NDE`) reads the copy's public
address instead (owner, 2026-12-21).

## Found by the export: things wrong or unused in live

None blocks building the copy. Each goes to the owner as its own item.

- **The Location Editor cannot save.** Its add, edit and delete send to `<server address>/csv`,
  a route that does not exist (checked 2026-12-21: it answers "Missing Authentication Token";
  `/api/csv` answers normally). The tab is still in the staff app. Its retirement is already
  planned (issues 189 and 252).
- **Error replies have no CORS header** (see Server address): the issue 43 setting is not applied,
  although the infrastructure document says it is.
- **Unused leftovers:** the second login app, the unused sign-in check on the server address, the
  `mockups/` read rule, the `S3_BUCKET` and `CLOUDFRONT_DISTRIBUTION_ID` settings.
- **Logs are kept forever.**
