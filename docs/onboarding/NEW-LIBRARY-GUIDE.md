# Building your own Primo NDE shelf map: a guide for a new library

At Tel Aviv University's Sourasky Central Library, a patron who finds a book in Primo NDE
clicks **Shelf map** and sees the floor plan with the right shelf highlighted. Librarians keep
the map up to date themselves, in a small web app. Both parts are open source, and you are
welcome to use them as the starting point for your own library.

This guide has two parts:

- **Part 1, for the library team:** what you will get, what you need to prepare, and who
  does what. No technical knowledge needed.
- **Part 2, for your developer or AI coding assistant:** how to adapt and run the software.
  If you work with an AI assistant (such as Claude Code), give it this whole file, plus
  access to copies of the two repositories, and ask it to follow Part 2.

> **One thing the software does not do: it cannot draw floor plans.** You draw each floor
> once, outside the software, following the rules in section 1.3. This is the largest piece
> of library work, and it has to be done before anything else is useful.

The two repositories:

| Part | What it is | Repository | Licence |
|---|---|---|---|
| Shelf map button | The button and map window patrons see in Primo NDE | [hagaybar/TAU_customModule](https://github.com/hagaybar/TAU_customModule) (folder `src/app/custom1-module/cenlib-map`) | BSD-3 (Ex Libris starter kit) |
| Staff app | The web app librarians use to keep the map up to date, and its back end on Amazon Web Services | [hagaybar/NDE_MAPS_MANGER](https://github.com/hagaybar/NDE_MAPS_MANGER) | MIT |

This guide was last revised on 16 December 2026, against `NDE_MAPS_MANGER` at commit `69cdc6b`
and `TAU_customModule` at commit `adbb6c6`. Where it and a repository's README disagree on a
count, this guide is newer. Questions: open an issue in either repository.

---

## Part 1: For the library team

### 1.1 What you will have at the end

- In Primo NDE, a **Shelf map** button on the location of every item whose call number you
  have mapped. It opens a window with the floor plan and the shelf highlighted. If a call
  number fits several shelves, all of them are highlighted.
- **The button takes the place of Primo's own "Locate" button**, but only on locations you
  have mapped. Everywhere else, Locate stays as it is.
- A **staff web app**, behind a login, where librarians:
  - move a range of call numbers to another shelf by clicking on the floor plan;
  - add, correct or delete ranges;
  - see a list of errors in the data (for example, a range pointing to a shelf that is not
    on the plan) and fix them;
  - undo a mistake by bringing back one of the last 20 versions;
  - upload a new floor plan after a reorganisation, and decide what happens to the call
    numbers of shelves that moved or disappeared;
  - open accounts for colleagues, as *administrators* (everything) or *editors* (can be
    limited to some collections, floors or call-number ranges). A new colleague gets an
    email invitation with a temporary password and chooses their own at first login.
- Changes saved in the app reach Primo within about five minutes.

**What needs a developer after launch.** Moving, adding or correcting ranges on existing
collections does not. These do: adding a **new collection** (or a collection whose name changes
in Primo), adding a floor, and checking the button after each Primo release (Ex Libris changes
NDE regularly, and a yearly framework upgrade is due in February 2027). Our own upkeep is a few
days a month.

### 1.2 What you need to prepare

| What | Who usually does it | Notes |
|---|---|---|
| **Floor plans**, one per floor | Someone comfortable with drawing software | See 1.3. The biggest piece of library work. Our plans were drawn in PowerPoint, and the shelf codes were added in Inkscape, a free drawing program. |
| **The mapping table**: which call-number ranges are on which shelf | Librarians who know the collections | See 1.4. Start in a spreadsheet (Excel is fine); it is saved as a CSV file, a plain spreadsheet format. |
| **Your locations as Primo shows them** | Whoever knows your Alma locations | See 1.5. The most common reason a button is missing. |
| **Clean item data in Alma** | Cataloguing / Alma team | Primo must show a call number on the location line, Dewey class first (see 1.4). The button reads it from what Primo displays, so it can come from the holding record; it does not need to be in the item record. In November 2026 seven of our records had no button; the cause was the Alma data, not the map. |
| **Decisions** | Project lead | See 1.6. |
| **An Amazon Web Services (AWS) account** | IT | The back end runs there. With our usage the cost is very small. |
| **Alma administrator access** to upload the Primo customisation package (the file that adds the button) | Your Primo/Alma administrator | Uploaded in Alma: Discovery, View List, Edit view, Manage Customization Package. Upload to a test view (a copy of your Primo that patrons do not see) first. |
| **A developer, or a staff member working with an AI coding assistant** | IT or library systems | To adapt and install the software (Part 2). |

### 1.3 Drawing a floor plan

Each floor ends up as an **SVG** image (a standard drawing format; Inkscape saves it
directly). For the software to recognise shelves, each shelf on the drawing must be:

- **a separate filled shape** (a rectangle or outline), so it can be coloured when highlighted;
- **given a unique code**, which becomes the shelf's name in the mapping table. Use meaningful
  codes such as `R1A_12_a` (reading room 1A, case 12, side a), never the automatic names the
  drawing program invents (`rect123`, `path45`);
- **marked as a shelf** (your developer adds this mark in bulk; see 2.8).

Keep the drawing simple: shapes and text labels, no special effects, no linked pictures.
Name the files `floor_0.svg`, `floor_1.svg` and so on. Start small: draw one room with five
shelves, put five matching lines in the table, and have your developer load just that. It
shows everyone the rules faster than any description. Our full drawings are in
`TAU_customModule/docs/features/map_cenlib_shelves/` if you want to see a finished example.

### 1.4 Building the mapping table

Each line of the table says: *in this collection, call numbers from X to Y are on this shelf,
on this floor.* For example (the shelf codes are made up):

| Library | Collection | From | To | Shelf code | Floor | Shelf label |
|---|---|---|---|---|---|---|
| Central Library | Classical Studies | 930.5 | 930.5 | R1A_12_a | 1 | 12 A |
| Central Library | Classical Studies | 930.5 | 930.5 | R1A_12_b | 1 | 12 B |
| Central Library | Reading Room 1A | 300 | 320 | R1A_53_a | 1 | 53 A |

- A class spread over several shelves is **several lines**, one per shelf (as with 930.5 above).
  Patrons then see every possible shelf highlighted.
- All shelves for one collection and call number must be on **one floor**. If they are not,
  the map shows only the first floor.
- Overlapping ranges are allowed, but the app warns about them so you can check they are
  intentional.
- Write Dewey class numbers with three digits before the point (`099.5`, not `99.5`).
- Leave out the author letters at the end of a call number (the "Cutter"); the button ignores
  them.
- Every library and collection name has a second-language column (ours is Hebrew). If you work
  in one language, your developer decides what goes there (see 2.6).

Our table has 422 lines for 388 shelves, 19 collections and 3 floors.

### 1.5 Collecting your location names

The button matches the **library and collection names exactly as Primo shows them on a record**,
not the Alma codes. A difference of one letter, a space or a full stop means no button. For each
collection you map:

1. Find a record with an item in that collection and open it in Primo NDE.
2. Copy the library name and the location (collection) name from the record's location area,
   exactly, character for character.
3. Switch Primo's interface language and copy them again: they may differ by language.
4. Put the names in a list for the developer, and use exactly these names in the mapping table.

### 1.6 Decisions to make early

1. **How many floors?** Ours has three (0, 1, 2). Another number is a programming change.
2. **Which interface languages?** Ours is Hebrew first, with English. Each language means
   translating the staff app's texts and the button's texts.
3. **Which call-number scheme?** The software is built for **Dewey**. Library of Congress or
   a local scheme needs new sorting rules written by the developer (Part 2, section 2.7).
4. **One library or several?** The software handles one library. A design for several exists
   but is not finished.
5. **Replace Primo's Locate button?** On mapped locations the Shelf map button hides Locate. If
   you use Locate today (or another map service through it), decide whether that is acceptable.
6. **What may an editor with no limits set do?** Decide whether an editor account with no
   collections or ranges assigned can edit everything or nothing. Your developer makes the app
   and the server agree (2.10).
7. **Do you want usage statistics?** We count every opening of the map (and whether a shelf
   was found) in Mixpanel, an analytics service with a free plan. Optional.

### 1.7 Who does what, and how long it took us

We were two people, both librarians: a map and data specialist, who drew the plans, checked the
data against the real shelves, designed the staff app with the developer and tested it; and a
developer working with an AI coding assistant. The developer's 150 to 250 hours were spread over
about 65 days between January and December 2026. The drawing and data work came on top of that,
about 14 working days. Your software time should be shorter, because you start from working
code.

One risk to plan for: with a team this small, the know-how sits with one or two people. Keep
notes, and let a second person learn the staff app and the Alma upload.

A suggested order:

1. Draw the floor plans, build the mapping table and collect the location names (library team).
2. Set up AWS and adapt the software (developer, Part 2).
3. Load your plans and table, and test the staff app with a few librarians.
4. Install the Primo button in a **test view**, check it against real records, then put it
   in your live view.
5. Walk the floors with the map and correct the data.

---

## Part 2: For the developer or AI coding assistant

You are helping a library build its own copy of this system. Work through the steps in order,
run the check at the end of each one, and stop to ask the library team whenever this guide says
a decision is theirs (Part 1, section 1.6).

> **Until step 2.3 is finished, your fork still points at TAU's systems.** A fresh copy of the
> staff app talks to TAU's API and login; a fresh add-on reads TAU's data; a Lambda deployed
> without the Cognito variables trusts TAU's user pool. Nothing can be written to TAU without a
> TAU staff login, but you can waste hours against the wrong system, or deploy functions that
> accept TAU's users. **Do not run the staff app against real services or deploy anything until
> the "nothing of TAU's is left" check in 2.3 passes.**

**About the repositories' own agent rules.** Both repositories contain a `CLAUDE.md` written for
TAU's own agents. Keep and follow these parts: the staff app's "Rules" section and its
`primo-maps-dev` skill in `.claude/skills/` (the reasons behind each rule; several come from
real production incidents). Rewrite these parts for your library, because they describe TAU's
arrangements and would stop you from doing steps in this guide: the deploy broker (`tau-deploy`),
"infrastructure is owner-only", the owner-approval workflow (`WORKFLOW.md`), the board and issue
rules, and the add-on's "`main` is production" branch rules.

### 2.1 How the system fits together

```
 Librarian ──login──▶ Staff app (static site, admin/) ──▶ API Gateway ──▶ 20 Lambda functions
                                                                           │
                                                                           ▼
 Patron ──▶ Primo NDE ──▶ Shelf map button ──reads──▶ CloudFront ──▶ S3 bucket
                          (Angular add-on)            (public)        data/mapping.csv
                                                                       maps/floor_N.svg
```

- **S3 bucket** holds `data/mapping.csv`, `maps/floor_N.svg`, the staff app under `admin/`,
  old versions under `versions/` (newest 20 per file) and a `staging/` area for new floor plans.
- **CloudFront** serves the bucket. The Primo add-on reads the CSV and SVGs from it; the staff
  app is served from it at `/admin/index.html`.
- **Cognito** handles staff login. Role and editor scope are custom attributes:
  `custom:role` (`admin` | `editor`) and `custom:allowedRanges` (JSON).
- **API Gateway (REST, stage `prod`) + 20 Lambdas** (ES modules) do every write: save the CSV,
  upload/replace/delete maps, versions and restore, user management, and the staging flow for
  replacing a floor plan (upload, validate, reconcile, promote, plus discard and status). Every
  Lambda checks the role itself (`lambda/role-auth.mjs`); the UI only mirrors it.
- **The add-on** (Angular 19, built on Ex Libris' NDE CustomModule starter kit) mounts a button in
  the `nde-location-top` slot, reads the library, collection and call number of the holding,
  finds matching CSV rows, and opens a dialog with the floor SVG and the shelf highlighted.

### 2.2 Step 1: Fork and run the tests

1. Fork both repositories. Do not change the licences.
2. Staff app: `cd admin && npm ci && npm test`; `cd lambda && npm ci && npm test`. Both must
   pass before you change anything (991 and 441 tests on 2026-12-16).
3. Add-on: use Node 18.20.8 (`.nvmrc`), then `npm ci`. Unit tests run in Chrome (Karma) and
   watch by default; for a run that returns, use
   `npm test -- --watch=false --browsers=ChromeHeadless`. Also run `npm run test:scripts`.
   `npm run test:smoke` opens TAU's live Primo and TAU's records; rewrite it later (2.11).
4. Read the staff app's `CLAUDE.md` "Rules" section and the `primo-maps-dev` skill.

Check: all three suites pass on the unmodified forks.

### 2.3 Step 2: Move hardcoded values into one configuration place

Nothing on the client side reads configuration from the environment; endpoints and IDs are
`const` declarations spread over many files. Do this refactor first, with tests, before you
put in your own values. Find every place with `grep`:

| Value | Where it is today |
|---|---|
| CloudFront domain | `CLOUDFRONT_URL` in 9 modules under `admin/` (map-editor, svg-loader, promote-refresh, user-management, location-editor, errors-dashboard, svg-manager, csv-editor, services/svg-parser) |
| API Gateway URL | `API_ENDPOINT` in 7 modules, `API_BASE_URL` in `admin/user-service.js`, and a literal URL in `admin/components/location-editor.js` |
| Cognito pool, client, hosted-UI domain, redirect URIs | `admin/auth-config.js` |
| Bucket name | `const BUCKET` in 15 Lambda files |
| CloudFront distribution ID | `DISTRIBUTION_ID` in `putCsv`, `promoteStaging`, `restoreVersion`; `CF_DIST_ID` in `uploadSvg`, `deleteSvg` (two names: grep for both) |
| Cognito pool ID fallback | `lambda/auth-middleware.mjs` and the five user Lambdas fall back to TAU's pool when `COGNITO_USER_POOL_ID` is unset: remove the fallback |
| Cognito client ID | `auth-middleware.mjs` skips the token audience check when `COGNITO_CLIENT_ID` is unset: make it required |
| AWS region (`us-east-1`) | about 17 Lambda files, including `lambda/shared/` |
| Add-on CDN URL | `TAU_customModule/src/app/custom1-module/cenlib-map/config/data-source.config.ts` and `scripts/sync-map-assets.mjs` |
| Add-on Primo host | `TAU_customModule/proxy/proxy.const.mjs` |

Suggested target: one `admin/config.js` for the staff app, and Lambda environment variables
(`BUCKET`, `DISTRIBUTION_ID`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`,
`BUNDLE_INVARIANT_ENABLED`) for the back end. A function that starts without a required
variable should fail loudly, not fall back.

Check before copying: `admin/components/location-editor.js` saves to `<api>/prod/csv` (no
`/api/` segment) and reads the token from `localStorage['idToken']`, unlike every other module
(`/api/csv`, key from `auth-config.js`). Treat it as a likely bug and align it with the others.

**Check, "nothing of TAU's is left":** search both forks (excluding `node_modules`, `.git` and
TAU's data files you will replace in 2.8) for TAU's CloudFront domain, API Gateway ID, Cognito
pool ID, app client ID, hosted-UI domain, bucket name and distribution ID. Take each value from
the files listed above before you change them. Expected result: zero hits outside your new
config file and its tests. Re-run this check before every deploy until launch.

### 2.4 Step 3: Set up AWS (needs someone with AWS rights)

The repository has no infrastructure template; you will create these resources yourself
(writing them as CloudFormation, SAM or Terraform is worth it: you will rebuild at least once).
In this order:

1. **S3 bucket.** S3 Block Public Access must allow a public bucket policy (the map data is
   public). The policy needs three statements; `bucket-policy.json` in the repo has only the first
   two, so add the third:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Sid": "PublicReadData", "Effect": "Allow", "Principal": "*",
         "Action": "s3:GetObject", "Resource": "arn:aws:s3:::<bucket>/data/*" },
       { "Sid": "PublicReadMaps", "Effect": "Allow", "Principal": "*",
         "Action": "s3:GetObject", "Resource": "arn:aws:s3:::<bucket>/maps/*" },
       { "Sid": "CloudFrontReadAll", "Effect": "Allow",
         "Principal": { "Service": "cloudfront.amazonaws.com" },
         "Action": "s3:GetObject", "Resource": "arn:aws:s3:::<bucket>/*",
         "Condition": { "StringEquals": { "AWS:SourceArn":
           "arn:aws:cloudfront::<account-id>:distribution/<distribution-id>" } } }
     ]
   }
   ```
   Without the third statement every `/admin/*` request returns 403 and the staff app never
   loads. Add a lifecycle rule that expires `staging/` after 7 days. **Do not add bucket CORS,
   ever:** CloudFront adds the CORS header; bucket CORS once caused an outage in which the map
   disappeared from Primo (see `docs/AWS-INFRASTRUCTURE.md`).
2. **CloudFront distribution** with the bucket as origin (Origin Access Control), methods
   GET/HEAD/OPTIONS, cache policy `Managed-CachingOptimized`, response headers policy
   `Managed-CORS-With-Preflight` (gives `Access-Control-Allow-Origin: *`). Then put its ARN into
   the bucket policy above.
3. **Cognito user pool:**
   - custom attributes `role` and `allowedRanges` (string, mutable). Give `allowedRanges` the
     maximum length (2048): it holds a JSON list of an editor's collections, floors and ranges;
   - a hosted-UI domain and one public app client (no secret, authorization-code flow, scopes
     `openid email profile`), with callback and sign-out URLs for `http://localhost:8080/` and
     `https://<your-cdn>/admin/index.html`;
   - in the app client, allow **read** of `custom:role` and `custom:allowedRanges`, so the ID
     token carries them. Without this, login works but every user looks role-less;
   - invitation emails: Cognito's default sender works for a handful of users and has a low
     daily limit; switch to Amazon SES if you will invite many;
   - create the first user with `custom:role=admin`, from the AWS console. Cognito emails a
     temporary password and asks for a new one at first login.
4. **IAM role** for the Lambdas. Least privilege, from the calls the code makes:
   - S3 on the bucket: `GetObject`, `PutObject`, `DeleteObject`, `ListBucket`;
   - `cloudfront:CreateInvalidation` on the distribution;
   - Cognito on the pool: `AdminCreateUser`, `AdminDeleteUser`, `AdminDisableUser`,
     `AdminEnableUser`, `AdminGetUser`, `AdminSetUserPassword`, `AdminUpdateUserAttributes`,
     `ListUsers`;
   - basic execution (CloudWatch Logs).
5. **20 Lambdas**, one per `.mjs` file in `lambda/` that is listed in the route table below
   (the other three `.mjs` files there are shared libraries). For each:
   - runtime: the newest Node.js runtime AWS offers (TAU runs `nodejs20.x`; AWS stops new
     functions on retired runtimes, so check, and rerun the lambda tests on the version you pick);
   - handler `<name>.handler`, timeout **30 seconds**, memory **128 MB** (the default 3-second
     timeout is too short for a save, which writes S3, prunes versions and clears the cache);
   - the environment variables from section 2.3, all of them, on every function;
   - code: a zip built fresh from source (2.9). Never upload an old zip.
6. **REST API** with one stage `prod`. Routes:

   | Route | Method | Lambda |
   |---|---|---|
   | `/api/csv` | GET, PUT | getCsv, putCsv |
   | `/api/svg` | GET, POST, DELETE | listSvg, uploadSvg, deleteSvg |
   | `/api/versions/csv`, `/api/versions/svg` | GET | listVersionsCsv, listVersionsSvg |
   | `/api/versions/csv/{versionId}` | GET | getVersion |
   | `/api/versions/csv/{versionId}/restore` | POST | restoreVersion |
   | `/api/users` | GET, POST | listUsers, createUser |
   | `/api/users/{username}` | PUT, DELETE | updateUser, deleteUser |
   | `/api/users/{username}/reset-password` | POST | resetUserPassword |
   | `/api/staging/upload`, `/validate`, `/reconcile`, `/promote`, `/clear` | POST | uploadStagingSvg, validateStaging, applyReconcileToStaging, promoteStaging, clearStaging |
   | `/api/staging/status` | GET | getStagingStatus |

   For every method: authorization **NONE** (each Lambda checks the token itself), Lambda proxy
   integration, and a Lambda invoke permission for API Gateway (`aws lambda add-permission`).
   Add an `OPTIONS` mock on every resource returning the CORS headers. Set the gateway response
   `DEFAULT_5XX` to add `Access-Control-Allow-Origin: '*'`. Lambdas must return CORS headers on
   errors too (use `createAuthResponse()` in `auth-middleware.mjs`). **Deploy the stage**
   (`aws apigateway create-deployment`) after any route change, or the changes are invisible.

   `deploy-staging-lambdas.sh` shows all of this for the six staging routes and is a good
   model, but do not just extend it: it hardcodes TAU's API ID, the ID of TAU's `/api` resource,
   the role name and the `primo-maps-` function prefix, and it only creates children of
   `/api/staging`. Replace those, and add path handling for `{versionId}` and `{username}`.

Check: `curl -I https://<your-cdn>/data/mapping.csv` returns 200 with
`access-control-allow-origin: *` (after you seed data in 2.8); `https://<your-cdn>/admin/index.html`
loads the staff app (after 2.9) and you can log in as the admin; the Users page lists the admin.

### 2.5 Step 4: Make the add-on build for your view, with only the shelf map

The add-on repository is TAU's whole Primo customisation, not only the map. An unmodified fork
puts TAU's external-search panel, no-results links, announcement banner and collection filter,
plus TAU's styles, footer and homepage, into your Primo. Two ways out:

- **A. Strip the fork** (keeps the build tooling as it is):
  1. In `build-settings.env`, set `INST_ID`, `VIEW_ID` and `ASSET_BASE_URL`
     (`/nde/custom/<INST_ID>-<VIEW_ID>`).
  2. Declare your view: add it to `VIEW_FAMILY` in `scripts/select-view.mjs`, with a new family
     name. Until you do, every build, test and dev-server run stops with `UnknownViewError`.
  3. Create that family's asset folder under `src/assets/views/<family>/` (see the README there
     for the files: `custom.css`, `custom.js`, footer and homepage HTML) and its component map
     under `src/app/views/<family>/`, with only the `nde-location-top` entry
     (`CenlibMapButtonComponent`).
  4. Delete the other four feature folders under `src/app/custom1-module/` and TAU's view
     families (`nde`, `tma`) once nothing refers to them.
- **B. Start from Ex Libris' clean NDE CustomModule starter kit** and copy the
  `cenlib-map` folder in. It depends on `services/debug.util`, `services/ui-language`,
  `services/usage-tracking` and `state/asset-base.generated` from the add-on, the `papaparse`
  package, and `HttpClient` in the app bootstrap. Cleaner result, more wiring.

Recommend A to the team unless they already maintain their own customisation package (then B,
into that package).

**Usage tracking.** `scripts/check-tracking-build.mjs` refuses production builds without TAU's
Mixpanel token, but only for views named `NDE` or `NDE_TEST`. Under another view name it does
not apply. Tracking switches itself off when no token is set at build time (`TAU_MIXPANEL_TOKEN`), so a
library that does not want statistics leaves it unset; one that does sets its own Mixpanel
project token and adds its view to the tracked views in `services/usage-tracking.ts`.

Check: `npm run build` produces `dist/<INST_ID>-<VIEW_ID>.zip`; the unit tests pass; running
locally with `npm run start:proxy` (your Primo host in `proxy/proxy.const.mjs`) shows Primo with
none of TAU's banners or panels.

### 2.6 Step 5: Replace the library's own values

- **Library and collection names.** Use the list the team collected (1.5).
  - Staff app: `admin/components/edit-location-dialog.js` (`SINGLE_LIBRARY`) and the defaults
    in `admin/components/location-row.js`.
  - Add-on: `cenlib-map/config/library.config.ts` is a **whitelist**: the button shows only for
    a library and collection listed there (`checkShouldShow()` in `cenlib-map-button.component.ts`).
    Every collection in the CSV must be in it, or it gets no button. This is why a new
    collection needs a developer. Consider removing the whitelist check so the CSV is the only
    list; then new collections need no new package.
  - `cenlib-map/config/location-filter.config.ts` is not used anywhere; delete it.
- **Floors.** `0/1/2` appears in about 20 places, not only the constants the README names:
  `admin/services/data-model.js` (`FLOOR_VALUES`), `bundle-validator.js`, `utils/range-filter.js`,
  map-editor, csv-editor, location-row, edit-location-dialog, results-container,
  `lambda/shared/validateBundle.mjs`, `lambda/range-validation.mjs`,
  `lambda/shared/fetch-floor-svgs.mjs`, validateStaging, promoteStaging, uploadStagingSvg,
  applyReconcileToStaging, error texts and i18n strings. In the add-on, the dialog falls back to
  floor 2 when a row has no floor (`cenlib-map-dialog.component.ts`), and
  `config/floor-layout.config.ts` lists the floors. Prefer one shared list of floors.
- **Languages.** Staff app texts are in `admin/i18n/he.json` and `en.json`; the default is Hebrew
  and right-to-left (`admin/index.html`, `admin/i18n.js`). The add-on's button and dialog texts
  are hard-coded in the component files, not in a translation file.
  - The CSV has a second-language twin of every name column (`…He`), and **the staff app
    requires** `libraryNameHe` and `collectionNameHe` (`REQUIRED_FIELDS` in
    `admin/services/data-model.js`). The add-on looks rows up by both names.
  - For two languages other than Hebrew and English: reuse the `…He` columns for the second
    language and rename them only in the UI labels. For one language: either copy the same
    name into both columns, or remove the `…He` names from `REQUIRED_FIELDS` (the server does not
    require them), keeping the admin tests green. Ask the team
    which language is the default and whether it is right-to-left.
- **TAU data.** Replace `data/mapping.csv` and `maps/` in the staff app, and the bundled fallback
  in the add-on (`src/assets/cenlib-map/`, refreshed by `npm run sync:map-assets` from your CDN).

Check: the staff app, run locally against your own services, shows your library name in a new
row; the add-on, run locally, shows the button on a record from one mapped collection.

### 2.7 Step 6: Call numbers

Call-number order is a **plain string comparison** with one exception (`ML`/`MT` compare the
number after the prefix numerically). That works for Dewey only when the integer part is
zero-padded to three digits; the add-on pads the patron's call number and strips the Cutter
(everything from the first space followed by a Latin or Hebrew letter: `/\s+[A-Za-zא-ת].*$/`;
widen it if your author marks use another script).

It is implemented **four times** and the copies must behave identically:

- `lambda/range-validation.mjs` (`compareCallNumbers`)
- `admin/utils/range-filter.js` (`compareCallNumbers`, used for editor scopes)
- `admin/services/data-model.js` (`compareCallNumbers`, used for overlap warnings)
- add-on `services/shelf-mapping.service.ts` (`compareDeweyNumbers`, `canonicalizeCallNumber`,
  `removeCutter`)

Tests: `admin/__tests__/call-number-ordering.test.js`,
`lambda/__tests__/range-validation-compare.test.mjs`, the add-on's
`shelf-mapping.service.spec.ts`. For Library of Congress or a local scheme, write one
tokenising comparator (class letters, class number as a number, decimal, Cutters), add tests
with real call numbers from the library, then apply it to all four places. The rule that a
range's start and end share a prefix (error E004) may need to change too.

Check: the same list of 20 real call numbers from the library sorts identically in all four
test suites.

### 2.8 Step 7: Load the library's data

1. **Check the floor plans** before uploading. A shelf is any element with
   `data-map-object="shelf"` **and** a non-empty `id` (`lambda/shared/svg-shelves.mjs`). Also:
   - `id` must equal the CSV `svgCode` exactly (case-sensitive) and be unique on the floor;
   - no `width`/`height` on the root `<svg>`, use a `viewBox`;
   - shelves are filled shapes (`rect`, `path`, `polygon`), so the add-on's red fill shows;
   - no `<style>` blocks, scripts, `foreignObject`, links or linked images: the add-on's
     sanitiser (`services/svg-sanitizer.ts`) removes them; use inline attributes;
   - Hebrew or other right-to-left labels need `direction="rtl"` on the text element;
   - do not author `data-shelf-uid`; the server stamps it when a plan is promoted.
   `scripts/migrate-svg-add-shelf-marker.py` adds the shelf marker to every id listed in a CSV.
   A plan saved from PowerPoint usually needs a pass in Inkscape to set the ids.
2. **Check the CSV.** Columns, in order: `libraryName, libraryNameHe, collectionName,
   collectionNameHe, rangeStart, rangeEnd, svgCode, description, descriptionHe, floor,
   shelfLabel, shelfLabelHe, notes, notesHe`. Required: the four name columns (see 2.6 for
   one-language libraries), `rangeStart`, `rangeEnd`, `svgCode`, `floor`. All rows for one
   collection and call number must share a floor: the add-on shows only the first row's floor
   (`scopeToPrimaryFloor` in the dialog), and the staff app does not check this.
3. **Seed once** with `aws s3 cp` to `data/` and `maps/`. After that, every change goes through
   the app, which keeps versions and clears the CDN cache.
4. **Clean up, then turn on the server check.** Open the staff app, use the CSV Editor's
   "broken refs" filter and the Errors page until there are no errors, then set
   `BUNDLE_INVARIANT_ENABLED=true` on `putCsv` (passing all its other variables too; see 2.9).
   From then on, a save that points to a shelf missing from its floor plan is refused (HTTP 422).

Check: the Errors page is empty; `curl` of `/data/mapping.csv` and each `/maps/floor_N.svg` on
your CDN returns your files.

### 2.9 Step 8: Deploy and test

Staff app (no build step):

```bash
aws s3 sync admin/ "s3://<bucket>/admin/" --delete \
  --exclude '__tests__/*' --exclude 'coverage/*' --exclude 'node_modules/*' \
  --exclude 'jest.config.js' --exclude 'package*.json'
aws s3 cp admin/index.html "s3://<bucket>/admin/index.html" \
  --cache-control "no-cache" --content-type "text/html; charset=utf-8"
aws cloudfront create-invalidation --distribution-id <dist-id> --paths "/admin/*"
```

One Lambda (from the repository root):

```bash
cd lambda && npm ci --omit=dev && mkdir -p dist
zip -r dist/<name>.zip <name>.mjs auth-middleware.mjs role-auth.mjs range-validation.mjs shared/ node_modules/ package.json
aws lambda update-function-code --function-name <prefix>-<name> --zip-file fileb://dist/<name>.zip
npm ci   # restores the test tools that --omit=dev removed
```

When you change environment variables, pass **all** of them: `update-function-configuration`
replaces the whole set. When you change an admin module, bump its `?v=N` in every file that
imports it (except `svg-parser.js` and `data-model.js`, which are never imported with `?v=`).

Add-on: `npm run build` makes `dist/<INST>-<VIEW>.zip`. Upload it to a **test view** first,
open records from each mapped collection, then upload to the live view.

**Testing without touching live data.** There is one copy of everything: the staff app edits
the same table Primo reads (TAU has no separate test copy either). Before launch that is fine,
because no patron sees your Primo button until you upload it to the live view: test freely. After
launch, test changes in the add-on on the test view, and test staff-app changes with a move you
undo straight away ("Undo my changes", or restore the previous version).

End-to-end check, with the library team:

1. An editor moves a range to another shelf in the staff app and saves.
2. Within about five minutes, the Primo record for an item in that range highlights the new shelf.
3. The editor restores the previous version; Primo goes back.

### 2.10 Lessons from our production incidents

- Never add S3 bucket CORS (outage, 2026-07-08).
- Fetches of the floor SVGs and `mapping.csv` in the staff app use `cache: 'no-cache'`; keep the
  regression tests that guard this.
- The client-side checks only warn; the server is the gate. Keep both copies of the bundle
  validator, the SVG shelf parser and the CSV parser identical (parity tests on shared fixtures).
- After rendering dynamic content in the staff app, call `applyRoleBasedUI()`, or admin-only
  controls show to editors.
- Editor scope: decide with the team (1.6, item 6) what an editor with no scope may do, and make
  the server (`lambda/putCsv.mjs`) and the staff app (`admin/components/csv-editor.js`) apply the
  same rule, with a test on each side.

### 2.11 Keeping it working

- Ex Libris changes NDE regularly. Watch their "Release changes requiring customization review"
  page (our add-on has a weekly GitHub Action for this, `.github/workflows/exlibris-watch.yml`)
  and open the shelf map on a few records after each release. Rewrite `npm run test:smoke`
  (`tests/smoke/nde-smoke.spec.mjs`) for your Primo URL and your own record IDs, so it does this
  for you.
- NDE moves to Angular 20 in February 2027; the add-on is on Angular 19, so one more upgrade is
  ahead.
- Review updates to Ex Libris' CustomModule starter kit one by one before taking them.
- **Taking later fixes from TAU.** Step 2.3 rewrites the same files TAU keeps changing, so
  merges will conflict. Keep your configuration in its own file, add TAU's repositories as an
  `upstream` remote, and take fixes by reading TAU's commits and copying the ones you want
  (`git cherry-pick`), rather than merging whole branches.
