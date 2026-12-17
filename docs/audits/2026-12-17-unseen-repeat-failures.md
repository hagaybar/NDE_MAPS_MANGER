> **Status:** Created 2026-12-17 · Audit for issue 204 (failures that repeat unseen) · Read from the code on `main` at commit 46855cc. Nothing in AWS was looked at.

# Failures that repeat unseen: audit of how the shelf-map app runs

## The short answer

The two incidents behind this audit (a job that retried against Alma forever, and a folder that
grew a log file every five minutes) both came from something that **runs by itself, on a
schedule, with nobody watching**. This app has nothing like that. Nothing in it runs on a timer
on the server side; every piece of work starts because a staff member clicked something, and the
app never retries a failed request by itself. So the classic "endless loop burning a quota" is
not here.

What is here is a quieter version of the same shape: **a failure that leaves something behind,
repeated by a person who does not know it failed or why**. The most important ones:

1. A save the server refuses still writes a copy into Version History. Twenty refused attempts
   and one good save can push every real earlier version out of the 20-slot history, the only
   undo the staff have (finding 1, medium).
2. Two people saving the mapping at the same time: the second one silently erases the first
   one's work. Publishing new maps can also erase mapping edits made while the maps were waiting
   in staging (findings 2 and 3, medium).
3. Publishing ("promote") can be cut off half way in a way that the safety net does not catch,
   and the browser then says "failed" for something that partly happened (finding 5, medium).
4. Nobody is told when anything fails. Errors go to AWS logs and to one staff member's screen,
   nowhere else (finding 12, medium).

Everything AWS-side (alarms, log retention, Lambda time limits in production, bucket settings)
can only be confirmed in the AWS console; this audit says so at each point.

---

## Part 1: how the app runs (the run-context map)

### The pieces

- **Data in S3** (the production files): `data/mapping.csv` (about 110 KB, 420 lines in the repo
  copy) and `maps/floor_0.svg`, `floor_1.svg`, `floor_2.svg` (about 130 to 170 KB each).
  Beside them: `versions/data/` and `versions/maps/` (the Version History copies) and `staging/`
  (maps waiting to be published, plus the lock file `staging/.meta.json`).
- **CloudFront** serves `/data/*`, `/maps/*` and `/admin/*` to everyone. The Primo addon (what
  patrons see) reads the CSV and the floor maps anonymously from it. Caching uses the AWS
  "CachingOptimized" policy (`docs/AWS-INFRASTRUCTURE.md`), so a changed file is only seen
  quickly if the save also asks CloudFront to drop its copy ("invalidation").
- **20 Lambdas behind API Gateway**, one per action, all started by a request from the admin
  site. Each checks the Cognito sign-in and the role inside the function (`lambda/role-auth.mjs`).
- **The admin site** (a browser app under `admin/`), used by library staff with the `admin` or
  `editor` role.
- **Cognito**: sign-in, and the user list managed from the admin site.

### How each part starts, and whether two copies can run at once

- **Nothing is scheduled.** There is no timer, no EventBridge rule and no S3 event trigger in the
  repo (`deploy-staging-lambdas.sh` creates only API routes). The only automatic process is the
  S3 rule that deletes anything under `staging/` 7 days after it was last written
  (`docs/AWS-INFRASTRUCTURE.md`, "Staging Lifecycle Policy"). Confirm in AWS that no other
  trigger exists.
- **Every Lambda starts from one browser request** and API Gateway calls it once; API Gateway does
  not retry. Two copies of the same Lambda **can** run at once (two staff members, or one person
  with two tabs). Nothing in the code limits that, and reserved-concurrency settings, if any, are
  AWS-only.
- **The browser app** has a few timers, all bounded (checked in Part 2).

### Entry-point table

| Entry point (file) | Started by | Reads | Writes | Calls | Who depends on it |
|---|---|---|---|---|---|
| `putCsv` | Save in CSV Editor or Map Editor (editor, admin) | `data/mapping.csv`, 3 floor maps | a history copy in `versions/data/`, `data/mapping.csv`; deletes old history copies | S3, CloudFront invalidation | Patrons (via Primo), all staff |
| `restoreVersion` | Restore in Version History (editor, admin) | a history copy, `data/mapping.csv`, 3 floor maps | a history copy, `data/mapping.csv`; deletes old copies | S3, CloudFront | Patrons, staff |
| `getCsv`, `getVersion`, `listVersionsCsv`, `listVersionsSvg`, `listSvg` | Opening screens | S3 | nothing | S3 | Staff screens |
| `uploadSvg` | Adding a new map file (the floor replace path now goes through staging, `admin/index.html:124`) | the existing file | a backup in `versions/maps/`, the file in `maps/` | S3, CloudFront | Patrons, staff |
| `deleteSvg` | Delete on a map file (admin) | the file | a `_deleted` backup in `versions/maps/`; deletes the file | S3, CloudFront | Patrons, staff |
| `uploadStagingSvg` | Replace a floor map (admin) | the lock file | `staging/maps/floor_N.svg`, the lock file | S3 | The admin doing the replace |
| `validateStaging` | After upload / reconcile (admin) | staged and production files | the lock file (last result) | S3 | Same |
| `applyReconcileToStaging` | Reconcile wizard "Apply" / "Save these entries" (admin) | staged or production CSV, a floor map | `staging/data/mapping.csv`, the lock file | S3 | Same |
| `promoteStaging` | Publish (admin) | staged files, production files | history copies, production files; deletes staged files, resets the lock file | S3, CloudFront | Patrons, all staff |
| `clearStaging`, `getStagingStatus` | Discard / screen refresh (admin) | the lock file | staged files deleted, lock reset | S3 | Same |
| `listUsers`, `createUser`, `updateUser`, `deleteUser`, `resetUserPassword` | User management (admin) | Cognito | Cognito; `createUser` makes Cognito send an invitation email | Cognito | Staff sign-in |
| Admin site timers | Browser | CloudFront, the API | the browser's own storage | Cognito token endpoint, CloudFront | The signed-in staff member |

### What costs money or uses a shared limit

- **CloudFront invalidations**: one per save, restore, publish, map upload or delete. AWS gives
  1,000 invalidation paths a month free; at today's editing volume that is not reached (confirm
  on the AWS bill).
- **S3 storage and requests**: small. The largest repeat writer is a 110 KB history copy per
  CSV save.
- **Cognito email**: `createUser` sends an invitation email through Cognito
  (`lambda/createUser.mjs:168`). Cognito's built-in email has a low daily limit; only bulk user
  creation would reach it.
- **No Alma, no paid API, no LLM** is called by anything in this repo.

### How it is updated, and what happens to work in flight

- Lambdas and the admin site are deployed through the deploy broker (`tau-deploy`), from
  `origin/main` only. A Lambda already running finishes on its old code; the next request gets the
  new code. The admin site is replaced as a whole (`--delete` sync); a staff member with the old
  page open keeps running the old code until they reload.
- A deploy that changes the lock file's shape or the staging flow while a staging session is open
  would meet an older lock file. Nothing in the code checks a version of that file.

---

## Part 2: each entry point against the checklist

The checklist from the issue: retries with no limit, growth with no limit, overlapping runs,
checks that come too late, repeated writes, swallowed errors, effects on shared things, and
whether anyone notices.

**Retries with no limit.** None found. No Lambda loops on a failure; the AWS SDK's own retry is
bounded (a few attempts per call, its default). In the browser:

- After a publish, `pollUntilFresh` (`admin/components/map-editor/promote-refresh.js:53-69`)
  checks every 3 seconds for at most 60 seconds, and can be cancelled. Bounded.
- The debug console refreshes every half second (`admin/components/debug-console.js:726`) only
  while it is open. Bounded by the person.
- The sign-in refresh timer (`admin/auth-service.js:283-298`) can loop if the token lifetime is
  set very short (finding 10).
- The staging "stuck" timer (`admin/components/staging-progress-modal.js:23`, 60 seconds) only
  shows a warning.

**Growth with no limit.**

- CSV history is capped at 20 by pruning after each successful save, restore and publish
  (`lambda/putCsv.mjs:189-216`, `lambda/restoreVersion.mjs:282-309`,
  `lambda/promoteStaging.mjs:187-215`). But refused saves add copies that only the next successful
  save prunes (finding 1).
- Map backups are pruned only by publish, only for the floor it touched; backups from deleting
  or replacing other map files are never pruned (finding 7).
- The Lambdas' Lambda-side cache of parsed floor maps grows by one entry per map change and is
  never trimmed (finding 11, very small).
- The browser's log buffer is capped at 500 entries (`admin/services/logger.js:55`); the local
  "trash" keeps 30 days (`admin/services/trash-service.js:11`). Fine.
- AWS logs: every Lambda writes to CloudWatch Logs. Whether those log groups have a retention
  period, or keep everything forever (the AWS default), can only be seen in AWS. At this volume
  the cost is tiny either way.
- S3 object versioning on the bucket (a bucket setting, different from the app's Version
  History): if it is on without a rule that expires old copies, every save keeps the old object
  forever. Only checkable in AWS.

**Overlapping runs.** Two saves at once (finding 2); a publish overwriting CSV edits made during
staging (finding 3); the staging lock is not safe against two admins at the same instant
(finding 8); a publish retried while the first is still running (finding 5).

**Checks that come too late.** `putCsv` writes its history copy before it checks the editor's
range and the bundle rule (finding 1). `promoteStaging` re-checks the bundle rule but not whether
production changed since staging began (finding 3).

**Repeated writes.** Refused saves (finding 1); reconcile "add" applied twice (finding 4); publish
retried after a misleading failure (finding 5); save reported as failed after it succeeded
(finding 6).

**Swallowed errors.** Deleting staged files after publish or discard ignores failures (finding
9); the browser ignores the answer of the automatic re-check after upload and reconcile (finding
9); the Map Editor hides the server's reason for refusing a save (finding 1).

**Effects on shared things.** The production CSV and maps are what patrons see in Primo; any
lost edit or half-published bundle reaches them. Cost effects are negligible.

**Whether anyone notices.** Not unless the person on screen understands the message (finding 12).

---

## Part 3: findings

Risk means what it would cost if it happens, weighed by how likely it is. Growth rate is for
today's usage (a handful of staff, edits in bursts).

### Finding 1: a refused save still adds a Version History copy, and enough of them erase the real history (medium)

- **Where:** `lambda/putCsv.mjs:81-107` writes a copy of the current file to `versions/data/`
  first; only then come the editor-range check (`113-141`, answers 403) and the bundle rule
  (`159-174`, answers 422). Pruning to 20 runs only after a successful write (`189-216`), keeping
  the 20 newest by date.
- **Trigger:** an editor (or admin) whose save is refused, who tries again. The Map Editor shows
  only a generic "save failed" message and drops the server's reason
  (`admin/components/map-editor.js:566-567`), so trying again is the natural reaction. The CSV
  Editor does show the reason (`admin/components/csv-editor.js:1098-1104`).
- **What happens:** each refused attempt adds a copy identical to the current file. After 20 or
  more refusals, the next successful save prunes everything but the 20 newest, which are all
  those identical copies. Every real earlier version is deleted. Version History then shows a
  list of same-content entries.
- **Growth:** one ~110 KB object per refused attempt, without limit until the next successful
  save; then a one-time loss of history.
- **Who notices:** nobody, until someone needs to roll back.
- **Risk: medium.** Version History is the staff's only undo; losing it is silent.

### Finding 2: two people saving the mapping at the same time: the second erases the first (medium)

- **Where:** `lambda/putCsv.mjs:180-186` overwrites `data/mapping.csv` with whatever the browser
  sent, without checking that the browser started from the file that is there now. The Map Editor
  (`admin/components/map-editor.js:550-560`) and CSV Editor (`admin/components/csv-editor.js:1086`)
  each send the whole file as it was when the page loaded, plus their own changes.
- **Trigger:** two staff members editing at overlapping times, or one person with two tabs.
- **What happens:** the later save replaces the earlier one. The earlier person's work disappears
  from production, with no message to either person. The lost content is still in Version
  History until 20 more saves push it out.
- **Growth:** one lost edit per collision.
- **Risk: medium.** Likelier as more editors get access (and with the onboarding of other
  libraries, issue 259).

### Finding 3: publishing new maps can erase mapping edits made while the maps waited in staging (medium)

- **Where:** a reconcile writes a full copy of the production CSV, with the changes, into
  `staging/data/mapping.csv` (`lambda/applyReconcileToStaging.mjs:56-66`, `141-147`). Publish
  copies that staged CSV over production (`lambda/promoteStaging.mjs:157-162`). The check at
  publish time (`49-71`) is only the bundle rule; it does not notice that production changed.
- **Trigger:** an admin opens a staging session with a reconcile; meanwhile an editor saves the
  mapping as usual; the admin publishes later (staging can stay open up to 7 days).
- **What happens:** the editor's saves vanish from production at publish. Publish writes a backup
  first, so the content is in Version History, but nobody is told to look.
- **Growth:** every save made during an open staging session that touched the CSV.
- **Risk: medium.**

### Finding 4: applying the "add new shelf" step twice adds the entries twice (low)

- **Where:** each call to `applyReconcileToStaging` reads the staged CSV and appends one row per
  "add" entry (`lambda/applyReconcileToStaging.mjs:111-136`), with no check that the row is
  already there. The browser sends one request per floor in a loop and stops at the first failure
  (`admin/components/svg-manager.js:541-551`), after earlier floors were already written.
- **Trigger:** a failure on the second floor, or a lost answer, followed by the admin pressing
  "Save these entries" again.
- **What happens:** the first floor's new entries appear twice in the staged CSV. Duplicates do
  not break the bundle rule, so publish lets them through to production; they show up later as
  overlaps in the data-quality screens.
- **Growth:** one duplicate set per retry.
- **Risk: low** (visible, and fixable by hand, but it lands in production).

### Finding 5: publishing can be cut off half way without the safety net, and then says "failed" (medium)

- **Where:** `lambda/promoteStaging.mjs:30-238` has no outer error catch. The roll-back
  (`167-184`, `255-282`) runs only when a single file copy throws an error. Anything else is not
  covered: the CloudFront call after the copies (`218-226`), the clean-up (`229-232`), or the
  Lambda being stopped at its time limit. The staging Lambdas were created with a 30-second
  limit (`deploy-staging-lambdas.sh:49`); the production setting is AWS-only. API Gateway also
  gives up after about 29 seconds and tells the browser it failed while the Lambda keeps going.
- **Trigger:** a slow S3 day, a CloudFront error, or a time-out during publish.
- **What happens:** the browser shows "Publish failed" (`admin/components/svg-manager.js:378-381`,
  `428-430`) although production may already have the new files. The lock stays held. If the
  admin presses Publish again, the files are backed up and copied a second time (another history
  slot per file, another invalidation). If the Lambda was stopped between two files, production
  is left with a new map and an old CSV (or the reverse), with no roll-back: shelves can stop
  being clickable for patrons until someone notices.
- **Growth:** one extra backup per file per retry; the half-published case lasts until noticed.
- **Risk: medium** (unlikely, but the worst case reaches patrons).

### Finding 6: a save can report failure after it has already succeeded (low)

- **Where:** in `lambda/putCsv.mjs` the production write (`180-186`) is followed, inside the same
  error catch, by the history pruning (`189-216`) and the CloudFront invalidation (`219-229`).
  The same order is in `lambda/restoreVersion.mjs:272-323`.
- **Trigger:** an S3 listing error or a CloudFront error after the write.
- **What happens:** the staff member sees "save failed" (HTTP 500) though the file changed.
  Without the invalidation, Primo may keep showing the old mapping for as long as CloudFront
  caches it (the cache lifetime is an AWS setting). Saving again adds another history copy and
  invalidation.
- **Growth:** one extra copy per retry.
- **Risk: low.**

### Finding 7: map backups outside publishing are never pruned; the version lists read only one page (low)

- **Where:** `lambda/deleteSvg.mjs:136-147` writes a `_deleted` backup; `lambda/uploadSvg.mjs:136-149`
  writes a backup when it replaces a file. Only publish prunes `versions/maps/`, and only for the
  floors it touched (`lambda/promoteStaging.mjs:187-215`). `lambda/listVersionsSvg.mjs:89-94` and
  `lambda/listVersionsCsv.mjs:84` read a single page of S3 results (S3 returns at most 1,000 names
  per page).
- **Trigger:** deleting or replacing map files that are not floor maps.
- **What happens:** the backups grow without a limit; past 1,000 objects in a folder the Version
  History lists would silently miss some.
- **Growth:** one ~150 KB object per delete or replace. At today's pace this takes years.
- **Risk: low.**

### Finding 8: the staging lock has no time limit in code and is not safe against two admins at the same instant (low)

- **Where:** taking the lock reads the lock file and then writes it
  (`lambda/shared/staging-meta.mjs:33-46`), so two uploads at the same moment can both "win".
  Only the lock's holder can publish or discard (`lambda/promoteStaging.mjs:45-47`,
  `lambda/clearStaging.mjs:30-32`); there is no time limit in the code.
- **Trigger:** two admins replacing maps at once; or the holder leaving mid-session.
- **What happens:** in the first case, one admin's staged file can be overwritten by the other's.
  In the second, everyone else is blocked. The 7-day S3 clean-up rule on `staging/` frees it in
  the end, if the rule covers the lock file too (confirm in AWS). That same rule can delete a
  staged map while the lock file, rewritten by a later check, still lists it; then every publish
  attempt fails until someone discards.
- **Growth:** none; a stuck state of up to 7 days.
- **Risk: low** (few admins today).

### Finding 9: errors ignored in staging clean-up and re-checks (low)

- **Where:** deleting staged files after publish or discard ignores any error
  (`lambda/promoteStaging.mjs:229-231`, `lambda/clearStaging.mjs:34-36`). The next session's
  reconcile and publish prefer a staged CSV when one exists
  (`lambda/applyReconcileToStaging.mjs:56-66`, `lambda/promoteStaging.mjs:56`, `295-306`). In the
  browser, the automatic re-check after upload and reconcile is sent without looking at its
  answer (`admin/components/svg-manager.js:502-506`, `557-561`, `969-973`).
- **Trigger:** a rare S3 delete failure; a failed re-check.
- **What happens:** a leftover staged CSV from an earlier session could be used by the next one
  (and published) for up to 7 days. A failed re-check leaves the screen showing the previous
  check's result.
- **Risk: low.**

### Finding 10: sign-in refresh can loop if the token lifetime is set to 5 minutes or less (low)

- **Where:** the browser renews the sign-in 5 minutes before it expires
  (`admin/auth-service.js:289-298`, `admin/auth-config.js:19`). If the token lasts 5 minutes or
  less, the delay is zero every time, so it renews again at once, forever, while the page is open.
- **Trigger:** a Cognito setting (token lifetime), which is only visible in AWS. The usual default
  is one hour, which is fine.
- **What happens:** a stream of requests to Cognito from every open admin page; Cognito would
  eventually refuse them and sign the person out.
- **Risk: low** (only after a settings change).

### Finding 11: the Lambdas' map cache saves no work and leaves downloads unread (low)

- **Where:** `lambda/shared/fetch-floor-svgs.mjs:23-29` downloads each floor map in full, then,
  if it has seen that version before, uses its cached result and leaves the download unread. The
  cache (`line 8`) is never trimmed.
- **What happens:** each save and restore downloads about 450 KB of maps whatever the cache says.
  Unread downloads can keep network connections busy inside a warm Lambda; in a burst of saves
  that can slow or stall later S3 calls in the same Lambda.
- **Risk: low.**

### Finding 12: nobody is told when something fails (medium)

- **Where:** across all Lambdas, failures are written to CloudWatch Logs (`console.error`) and
  returned to the one person on screen. The bundle-rule log line in `lambda/putCsv.mjs:161-167`
  is a log entry; whether it is turned into a CloudWatch metric with an alarm is AWS-only. No
  alarm, email or dashboard is set up in the repo.
- **What happens:** findings 1, 3, 5 and 6 all end with a person who believes something different
  from what happened, and no one else learning of it. A Primo shelf map that silently goes wrong
  would be found by a patron or a librarian, not by the app.
- **Risk: medium.** It is what turns each of the other findings from "a small error" into "an
  error nobody sees".

### Noticed, outside this audit

- The old Location Editor reads `data/mapping.csv` without the `no-cache` option
  (`admin/components/location-editor.js:212`) and saves the whole file to a different address with
  a sign-in token from a different storage place (`679-686`, `741-748`). Its saves likely never
  work; issue 252 (hide the old Location Editor) covers retiring it.

---

## Part 4: draft follow-up issues

These are drafts for the owner. None has been created on GitHub. Findings 7, 9, 10 and 11 are not
worth an issue on their own today; finding 9's clean-up part is listed with finding 8 below.

### Draft A: a refused mapping save leaves Version History untouched (finding 1)

**Title:** A refused mapping save leaves Version History untouched

**Why:** Today every save the server refuses still adds a copy to Version History, and enough
refused attempts can erase the real history, the staff's only undo.

**Done when:**
- [ ] A save refused because the editor is outside their range (403) adds nothing to Version History.
- [ ] A save refused by the shelf-and-floor rule (422) adds nothing to Version History.
- [ ] A successful save still adds exactly one copy, and history still keeps 20.
- [ ] Each of these is a Lambda test that fails before the change and passes after.

**Lane:** `lambda/`
**Risk: medium**: changes the live save path of every mapping save; production after deploy.
**Order:** Any order
**Decide first:** nothing
**Out of scope:** the Map Editor's error message (Draft B); changing the 20-copy limit; deploying; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft B: the Map Editor says why a save was refused (finding 1)

**Title:** The Map Editor says why a save was refused

**Why:** The Map Editor shows only "save failed", so a librarian tries again and again without
knowing that the server refused the change and why. The CSV Editor already shows the reason.

**Done when:**
- [ ] When the server refuses a save with a reason, the Map Editor shows that reason (in Hebrew and English UI).
- [ ] When there is no reason (network failure), the generic message stays.
- [ ] A browser test shows both cases.

**Lane:** `admin/`
**Risk: low**: one message on one screen; easy to undo.
**Order:** Any order
**Decide first:** nothing
**Out of scope:** the server's messages themselves; the CSV Editor; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft C: a mapping save never silently erases someone else's newer save (findings 2 and 3)

**Title:** A mapping save never silently erases someone else's newer save

**Why:** When two people save the mapping at overlapping times, or an admin publishes maps that
waited in staging, the later write replaces the earlier one with no message, and the earlier
person's work disappears from Primo.

**Done when:**
- [ ] A save based on an older copy of the mapping than the one now live is refused with a clear message ("someone else saved since you opened this; reload").
- [ ] Publishing staged maps whose staged mapping was made from an older live mapping is refused, or warns, as decided below.
- [ ] A save based on the current live mapping works as today.
- [ ] Lambda tests for each case, red before and green after; a browser test for the message.

**Lane:** `*` (the server check in `lambda/` and the browser sending which copy it started from in `admin/`)
**Risk: medium**: changes how every save is accepted; production after deploy.
**Order:** Any order
**Decide first:**
- What should happen at publish when the live mapping changed during staging? A) refuse and ask the admin to redo the reconcile; B) warn and let the admin publish anyway; C) merge automatically. Recommendation: A, because it is simple and nothing is lost silently; staging sessions are short and rare.
- Should this be split into two issues (saves; publish)? Recommendation: yes, saves first.
**Out of scope:** real-time co-editing; locking a row for one person; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft D: adding new shelves in the wizard twice does not duplicate entries (finding 4)

**Title:** Adding new shelves in the reconcile wizard twice does not duplicate entries

**Why:** If saving new shelves' library entries fails part way and the admin presses Save again,
the entries that already went through are added a second time and reach production as duplicates.

**Done when:**
- [ ] Sending the same "add" for the same shelf twice leaves one entry in the staged mapping.
- [ ] A Lambda test shows this, red before and green after.

**Lane:** `lambda/`
**Risk: low**: staging only, admin only; easy to undo.
**Order:** Any order
**Decide first:** nothing
**Out of scope:** rename and delete actions; the wizard's screens; issue 140 (reconcile keeps every column); the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft E: publishing either finishes or tells the truth about what happened (findings 5 and 6)

**Title:** Publishing maps either finishes, or says truthfully what was and was not published

**Why:** If publishing is cut off or an error comes after the files were copied, the admin sees
"failed" although production may have changed, sometimes only half of it, and a retry makes it
worse. The same "failed after success" can happen to a mapping save.

**Done when:**
- [ ] An error after the files are copied (for example the cache refresh) is reported as "published, but the cache refresh failed", not as a failure; the lock is released.
- [ ] Pressing Publish again after a publish that completed does not copy or back up the files again.
- [ ] A mapping save whose file write succeeded reports success even if a later step fails, and says which step.
- [ ] Lambda tests for each case, red before and green after.

**Lane:** `lambda/`
**Risk: medium**: the publish path and the save path, both production.
**Order:** Any order
**Decide first:**
- Lambda time limit for publish: A) the owner raises it in AWS (for example to 60 seconds) and the code stays; B) leave it, accept the small risk. Recommendation: A, since publish does many S3 steps one after another. This is an AWS setting, owner only.
**Out of scope:** changing how API Gateway times out; deploying; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft F: the staging lock is safe against two admins and cannot be stuck forever (findings 8 and 9)

**Title:** The map-staging lock is safe against two admins at once and frees itself when abandoned

**Why:** Two admins starting a map replace at the same moment can both get the lock, and a lock
left by someone who is away blocks everyone else until the 7-day clean-up. Leftover staged files
are deleted without checking the delete worked.

**Done when:**
- [ ] Two simultaneous uploads: exactly one gets the lock, the other is told who has it.
- [ ] A lock untouched for longer than the agreed time can be taken over by another admin, with a message.
- [ ] A failed delete of staged files is reported, not ignored.
- [ ] Lambda tests for each, red before and green after.

**Lane:** `lambda/`
**Risk: medium**: the publish workflow; production after deploy.
**Order:** Any order
**Decide first:** how long before an abandoned lock can be taken over: A) 1 day; B) 7 days (same as the S3 clean-up). Recommendation: A, because admins work in short sessions.
**Out of scope:** the S3 clean-up rule itself (owner only); the staging screens; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

### Draft G: the owner hears within a day when the app keeps failing (finding 12)

**Title:** The owner gets an email within a day when the shelf-map app keeps failing

**Why:** Today failures go only to AWS logs and to the one person on screen; a broken save or
publish can go unnoticed until a patron or librarian finds a wrong map.

**Done when:**
- [ ] A short runbook in `docs/` lists the alarms to create (server errors per Lambda, refused saves by the shelf-and-floor rule, failed publishes), who gets the email, and the log retention to set.
- [ ] The owner has created them in AWS (owner action) and a test failure produced an email.
- [ ] The runbook says how to check S3 bucket versioning and log retention, and what was found.

**Lane:** `docs/`
**Risk: low**: the repo change is a document; the AWS part is the owner's.
**Order:** Any order
**Decide first:** where alerts go: A) the owner's email; B) a shared library mailbox. Recommendation: A to start, since only the owner can act on them today.
**Out of scope:** writing code that sends alerts; dashboards; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).

---

## What only AWS can confirm

- That no scheduled trigger or S3 event calls any Lambda.
- The production Lambdas' time limits and any concurrency limits.
- The CloudFront cache lifetime for `/data/*` and `/maps/*`, and the invalidation count per month.
- CloudWatch log retention, and whether any metric or alarm exists.
- Whether S3 object versioning is on for the bucket, and any rule that expires old versions.
- That the 7-day `staging/` clean-up rule also applies to the lock file.
- The Cognito token lifetime (finding 10).
