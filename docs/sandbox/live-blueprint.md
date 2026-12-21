> **Status:** Draft · 2026-12-21 · from this repo only. To be completed from the owner's
> read-only export (`scripts/sandbox/export-live-setup.sh`, issue 289). Part 2 of issue 282.

# Blueprint of the live setup

What the live Primo Maps setup in Amazon is made of, written for whoever builds the practice copy
(sandbox). The copy must match this. Every item says what it is, its settings, and why it matters.
Items marked **(to confirm)** come from code or older docs and are checked against the export.
Open questions are collected at the end.

No Amazon account number, permission-policy text or secret is written here. The raw export, which
has them, is kept in the owner's private repo.

## The pieces, in one view

- **Storage** (S3 bucket `tau-cenlib-primo-assets-hagay-3602`): the shelf table, the three floor
  plans, saved versions, the staged map replacement, and the staff app's own files.
- **Cache and public address** (CloudFront distribution `E5SR0E5GM5GSB`, address
  `d3h8i7y9p8lyw7.cloudfront.net`): serves the public files to the patron map in Primo, and the
  staff app.
- **Server address** (API Gateway REST API `tt3xt4tr09`, stage `prod`): the routes the staff app
  calls.
- **Server functions** (Lambda, 20 functions named `primo-maps-<name>`): do the reading and
  writing.
- **Permission role** (IAM role `primo-maps-lambda-role`): what the server functions may touch.
- **Logins** (Cognito user pool `us-east-1_g9q5cPhVg`, sign-in page `primo-maps-auth`): staff
  accounts and their roles.
- **Deploy tool settings** (the broker's entry for this repo): where deploys go.
- **The patron map** (Primo add-on in TAU_customModule): reads the public files.

## Storage

- **Folders:** `data/mapping.csv` (the shelf table, public), `maps/floor_0.svg` to
  `floor_2.svg` (public), `versions/data/` and `versions/maps/` (saved versions, staff only),
  `staging/` (a map replacement in progress, staff only), `admin/` (the staff app's files).
- **No CORS rule on the bucket, on purpose.** The cache adds the CORS headers. A CORS rule on the
  bucket caused the 2026-07-08 outage: the cache froze one site's permission and served it to
  everyone. The copy's bucket must have none either.
- **Bucket policy:** read access for the cache only, through Origin Access Control (OAC); the
  bucket is not public by itself. **(to confirm)**
- **Lifecycle rule:** objects under `staging/` are deleted 7 days after creation
  (`expire-staging-after-7-days`).
- **Versioning, encryption, ownership, public-access block:** **(to confirm)** from the export.

## Cache and public address

- **Origin:** the storage bucket, through Origin Access Control.
- **Response headers policy:** `Managed-CORS-With-Preflight` (AWS managed). It adds
  `Access-Control-Allow-Origin: *` to every answer. This is what lets the patron map in Primo
  read the files.
- **Cache policy:** `Managed-CachingOptimized`: the cache key is the path only. Safe only because
  the CORS answer is the same `*` for everyone (see Storage).
- **Allowed methods:** GET, HEAD, OPTIONS. A preflight currently gets 403 from the origin. That
  is harmless: the patron map makes simple requests with no preflight.
- **Freshness:** the server functions clear the cache (an "invalidation") after every write to
  the public files. The staff app also asks for the four public files with `no-cache`.
- **Default root object, error pages, other behaviours:** **(to confirm)** from the export.

## Server address

- **Type:** REST API, one stage `prod`. Every route passes the request whole to its server
  function ("proxy" integration). **(to confirm)**
- **Sign-in check:** done inside each server function (it checks the sign-in token against the
  login pool), not by the server address. **(to confirm: whether an authorizer is attached)**
- **CORS:** each route has an OPTIONS method answered by the server address itself (MOCK), with
  `Access-Control-Allow-Origin: *`.
- **Error replies carry CORS:** the `DEFAULT_5XX` gateway response adds
  `Access-Control-Allow-Origin: '*'`. Without it, a crashed or slow function shows in the browser
  as a CORS error instead of the real error (issue 43).
- **Routes the staff app calls** (from the code):

  | Route | Methods | Function |
  |---|---|---|
  | `/api/csv` | GET, PUT | getCsv, putCsv |
  | `/api/svg` | GET, POST, DELETE | listSvg, uploadSvg, deleteSvg |
  | `/api/versions/csv`, `/api/versions/svg` | GET | listVersionsCsv, listVersionsSvg |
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

  **(to confirm)** every route, method and function pairing against the export.

## Server functions

- **Names:** `primo-maps-<name>` for the 20 functions in `lambda/` (the list is in
  `lambda/shared/environment.mjs`). Since issue 283 the copy's functions must be named
  `primo-maps-sb-<name>`, with exactly the same 20 names. Any other name refuses to run.
- **Code:** each function is its handler file plus the shared files and the installed packages,
  packaged from source by the deploy tool. Runtime, memory, time limit and architecture:
  **(to confirm)** from the export.
- **Settings on the functions:**
  - `COGNITO_CLIENT_ID`: the staff app's login app id, used to check that a sign-in token was
    issued for this app. If it is missing, that check is silently skipped, so the copy's
    functions must carry the copy's app id.
  - `COGNITO_USER_POOL_ID`: on live functions only, overrides the pool in the settings file. The
    copy's functions ignore it (issue 283).
  - `BUNDLE_INVARIANT_ENABLED=true` on putCsv: a save whose shelf code is not on its floor's plan
    is refused (HTTP 422).
  - Others: **(to confirm)** from the export.
- **Permission to be called:** each function allows the server address to call it (a resource
  policy). **(to confirm)**
- **Logs:** each function writes to `/aws/lambda/primo-maps-<name>`; retention **(to confirm)**.

## Permission role

- All 20 functions share `primo-maps-lambda-role`, with Amazon's `AmazonS3FullAccess`,
  `CloudFrontFullAccess` and `AWSLambdaBasicExecutionRole`, plus an inline policy for the login
  pool. **(to confirm)**
- **This is broader than needed: the live functions may touch any bucket and any cache in the
  account.** The copy must not reuse this role. It needs its own, allowed only the copy's bucket,
  the copy's cache and the copy's login pool. Narrowing the live role is a later, separate issue
  (owner's choice, issue 282).

## Logins

- **Pool:** `us-east-1_g9q5cPhVg`. Staff sign in through the hosted sign-in page
  `https://primo-maps-auth.auth.us-east-1.amazoncognito.com`, scopes `openid email profile`.
- **App:** one login app (id in the staff app's settings file), with return addresses
  `https://d3h8i7y9p8lyw7.cloudfront.net/admin/index.html` and `http://localhost:8080/`.
  **(to confirm: the full list, flows and token lifetimes)**
- **Roles:** each account carries `custom:role` (`admin` or `editor`) and `custom:allowedRanges`
  (an editor's call-number ranges). Groups, password rules, MFA and account recovery:
  **(to confirm)** from the export.
- **The copy:** its own pool, app and sign-in page name, with test accounts only. Staff accounts
  are never copied.

## Deploy tool settings

The broker's entry for this repo names the bucket, the cache id, the function prefix
`primo-maps-`, the 20 functions, and the test commands it runs before every deploy. The copy
needs a second entry (part 5 of issue 282), proposed by the agent and approved by the owner.

## The patron map

The Primo add-on reads `https://d3h8i7y9p8lyw7.cloudfront.net/data/mapping.csv` and
`/maps/floor_N.svg`. For the copy, a separate add-on build for the Primo sandbox NDE view
(`https://tau-psb.primo.exlibrisgroup.com/nde/home?vid=972TAU_INST:NDE`) reads the copy's public
address instead (owner, 2026-12-21).

## Open questions

- The Location Editor saves through `<server address>/csv`, without `/api`. Does that route
  exist, or is that save path unused? (`admin/components/location-editor.js`)
- Is an authorizer attached on the server address, or is the sign-in check only inside the
  functions?
- Does the `INTEGRATION_TIMEOUT` gateway response have its own settings? If so, it needs the CORS
  header too (issue 43).
- Is the bucket versioned? The app keeps its own saved versions under `versions/`, so the copy
  may not need it.
- Which settings do the live functions carry beyond the three above?
