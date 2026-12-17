# Spreadsheet round-trip (download → edit in a spreadsheet → upload) — Recommendation

> **Status:** Proposal · Created 2026-12-17 · Research answer for issue **#198**
> (roadmap #260, stage 0). Written recommendation only: no app or server code
> changes. The owner decides; if approved, the draft at the end becomes a
> separate implementation issue.

## The short answer

**Build it, but small, and as its own feature next to the visual editor (#189),
not inside it.** The first version is for administrators only, downloads and
uploads the *whole* mapping file, and an upload does not go live by itself: it
loads into the CSV Editor as unsaved changes, shows a plain list of what changed
and what is wrong, and goes live only when the administrator presses the existing
Save button. Build it after #189's pieces land.

Why this shape, in one paragraph: most of the safety net already exists, because
today's Save already sends and checks the whole file. What is missing is not
"checking" but the things a spreadsheet breaks *silently*: call numbers that lose
their leading zeros (`002` becomes `2`), Hebrew that turns into question marks,
and columns that move. None of today's checks notice those. So the new work is a
careful *front door* for files, plus a "what changed" preview, not a new save path.

One honest caveat: nothing in the repository records a real bulk job that was
painful on screen. The case for building rests on the job the issue describes
(re-pointing dozens of ranges after a reshelving). If no such job is expected in
the next months, "don't build yet" is a fair call, and nothing below goes stale.

## Why not fold it into #189, and why not let it replace #189

They solve different jobs.

- #189's bulk edit ("Apply to N") changes the **six shared text fields of one
  collection** at once (collection name, description, notes, in both languages).
  Its design explicitly keeps floor, range, shelf code and shelf label
  **row-specific** (issue #189, "Q3 Primary value").
- The round-trip is for **many range rows across collections**: new start/end
  values, splitting a range, re-pointing ranges to other shelves. That is exactly
  what #189 leaves out.

So it is a **complement**. To keep it from feeling like a second way to do the
same thing, give each a clear lane: the visual editor for "this shelf" and "this
collection's texts"; the file for "a list of many range changes I prepared
elsewhere". And put the file buttons where the power users already are: the
administrator-only CSV Editor (its tab is admin-only, `admin/index.html:35`,
and #189 keeps it that way).

## Answers to the issue's questions

### What pain does it solve that the on-screen editors do not?

Things a spreadsheet does in seconds and the grid cannot: sort and filter by any
column, fill a value down a block of rows, find-and-replace across a column,
paste a block of rows prepared by a colleague, and keep a working copy over
several days. Today's CSV Editor grid edits one cell at a time and has a text
search only (`admin/components/csv-editor.js:1166`). The Map Editor edits one
shelf at a time. #189 adds per-collection text editing, not range editing.

### Complement, supersede, or don't build?

Complement (see above). It does not supersede #189: the visual editor stays the
everyday tool, and editors (the non-admin role) never see this in version 1.

### Whole file or filtered download?

**Whole file.** Reasons:

1. It matches how saving already works. Both editors serialise the complete
   dataset and send it (`admin/components/csv-editor.js:1063`, `1084`;
   `admin/components/map-editor.js:551-552`), and the server replaces the whole
   file (`lambda/putCsv.mjs:179-186`). A whole-file upload is "the same Save, from
   a file".
2. A filtered download (one floor, or only an editor's permitted rows) forces a
   **merge** on upload: the rows the person never saw must be put back. The CSV
   Editor already does this merge for editors in the browser
   (`buildFullCsvData`, `admin/components/csv-editor.js:1003-1048`), matching
   rows by *position*. Positions are exactly what a spreadsheet scrambles (sort,
   insert, delete), so reusing that merge on an uploaded file would put edits on
   the wrong rows. A safe merge would need a stable row identity, which the file
   does not have (no row ID column; `lambda/range-validation.mjs:478-480` uses
   collection + floor + range as an approximate key).
3. The mapping file is already public on the CDN (it is what Primo reads), so
   giving the whole file to a signed-in person exposes nothing new.

Named risk if someone later wants a filtered version: **an upload of a partial
file by an administrator would silently delete every row not in it.** For
editors the server already refuses this (each missing row counts as a deletion
outside their range, `lambda/range-validation.mjs:508-522`), but administrators
skip that check (`lambda/putCsv.mjs:113`). The "what changed" preview below is
the guard: it shows "412 rows will be removed" before anything is saved.

### Which existing checks does an upload need, and are they wired for a file?

Yes, because an upload ends in the same Save. See the inventory table below.

### Changes to a shelf code (`svgCode`)

**Allowed, but shown and confirmed.** Re-pointing a range to a different,
existing shelf is one of the jobs this feature is for, so refusing it would
defeat the purpose. A *new or misspelled* shelf code is already refused: by the
browser check before Save (error E006, `admin/services/csv-validation.js:49-67`)
and by the server's bundle check (`lambda/shared/validateBundle.mjs:28-54`,
enforced in `lambda/putCsv.mjs:144-176`). What is new: the preview lists every
row whose shelf code changed, separately from other changes, and asks to confirm
("12 ranges now point to a different shelf"). Today no check notices a changed
shelf code as such; the editor-range check treats it as an ordinary
modification (`lambda/range-validation.mjs:524-552`).

### Failure experience

Not a raw error. Because the upload lands in the CSV Editor as unsaved changes,
problems show the way they already do there: per-row marks in the grid, the
problem counter, the "show only problems" filter, and a blocked Save with the
count (`admin/components/csv-editor.js:697-699`, `877-910`, `1063-1072`).
File-level problems (wrong columns, broken Hebrew, lost zeros) are new and are
shown *before* loading, as a short list: what is wrong, which rows (with the
spreadsheet's own row numbers), and how to fix it in Excel.

## Every check an uploaded file would go through

Order matters: file-level checks first (they decide whether the file can be read
at all), then the existing row checks, then the server.

| # | Check | What it catches | Exists today? | Where |
|---|---|---|---|---|
| 1 | File type and size | Not a CSV/XLSX, empty file | **New** | — |
| 2 | Text encoding | Hebrew saved in an old Windows encoding (shows as `�`) | **New** | — |
| 3 | Header row present and complete | Header deleted, renamed, missing or extra columns | **New** (partly caught later by accident, see note A) | — |
| 4 | Column order | Columns moved | **New**: reorder to the standard order, do not reject | standard order: `admin/services/data-model.js:17-32` |
| 5 | Byte-order mark, line endings | Excel's invisible start mark, Windows line endings | **Exists**, handled already (note B) | `admin/components/csv-editor.js:608`, `lambda/range-validation.mjs:411,418` |
| 6 | Line breaks inside a cell | A cell with Alt+Enter splits a row in two | **New** (both parsers split on line breaks first) | `admin/components/csv-editor.js:608`, `lambda/range-validation.mjs:406` |
| 7 | Fully blank rows | Trailing `,,,,` rows Excel leaves | **Exists** (server drops them) | `lambda/putCsv.mjs:27-31,73` |
| 8 | Lost leading zeros / reformatted call numbers | `002` → `2`, `039.95` → `39.95` | **New** (note C) | — |
| 9 | Required fields filled | Empty library, collection, range, shelf code, floor (E001) | **Exists** | `admin/services/data-model.js:38-47,530-540` |
| 10 | Floor is 0, 1 or 2 | E003 (browser), `invalid-floor` (server) | **Exists** | `admin/services/data-model.js:543-551`; `lambda/shared/validateBundle.mjs:31-42` |
| 11 | Range start ≤ end, same prefix | E002, E004 | **Exists** | `admin/services/data-model.js:553-585` |
| 12 | Duplicate rows | Same collection + range + shelf twice (E005) | **Exists** | `admin/services/data-model.js:588-620` |
| 13 | Shelf code exists on its floor | Invented or misspelled shelf codes (E006 / bundle) | **Exists**, browser and server | `admin/services/csv-validation.js:49-67`; `lambda/shared/validateBundle.mjs:28-54`; `lambda/putCsv.mjs:144-176` (live: `BUNDLE_INVARIANT_ENABLED=true`) |
| 14 | Overlapping ranges in a collection | W001 (warning only) | **Exists** | `admin/services/data-model.js:642-670` |
| 15 | Empty description | W003 (warning only) | **Exists** | `admin/services/data-model.js:675-686` |
| 16 | What changed vs. the live file | Rows added / removed / changed, shelf-code changes, mass deletion | **New** (note D) | — |
| 17 | Someone else saved since the download | Overwriting a colleague's newer change | **New** (note E) | — |
| 18 | Editor stays within assigned ranges | Editor touching rows outside their range | **Exists** on the server (403) | `lambda/range-validation.mjs:474-558`; `lambda/putCsv.mjs:109-142` |
| 19 | Old version kept for undo | Recovery after a bad upload | **Exists** | `lambda/putCsv.mjs:81-107`; Version History tab |

Rows 9-15 already run together on every CSV Editor save as one gate
(`validateDataset`, `admin/services/csv-validation.js:24-85`), and rows 7, 13,
18 and 19 on the server. Loading the upload into the CSV Editor means **all of
them are reused as they are**; only rows 1-4, 6, 8, 16 and 17 are new, and all
of the new ones run in the browser. No Lambda has to change.

**Note A, missing header today.** Both parsers treat the first line as the
header and look columns up by name (`admin/components/csv-editor.js:611-619`,
`lambda/range-validation.mjs:411-420`). If the header row is deleted, the first
data row becomes the "header", every real row loses its shelf code and floor,
and the server refuses the save with 400+ `invalid-floor` errors. Safe, but the
message tells the person nothing useful. Check 3 replaces that with "the first
row must be the column names; it is missing".

**Note B, byte-order mark.** Excel's "CSV UTF-8" adds an invisible mark at the
start of the file. Both parsers trim column names, and JavaScript's trim removes
that mark, so the first column is still recognised. The mark would, however, be
saved into the live file, because the server stores the text as received
(`lambda/putCsv.mjs:180-185`). Going through the CSV Editor avoids this: Save
re-writes the file from the parsed rows (`admin/components/csv-editor.js:1134-1150`).

**Note C, leading zeros.** Call numbers are compared as text, and leading zeros
are significant (`lambda/range-validation.mjs:212-233`; the same rule lives in
`admin/services/data-model.js:331`). So `2` is not `002`: it sorts after `100`.
None of checks 9-15 notices, because `2` is still a valid-looking number. The
live file has 12 rows with zero-padded values (`000`, `002`, `010`, `015`,
`039.95` and others), so this is a real risk, not a theoretical one. The check
should compare each changed value to the live file and flag a value that equals
the live one with its zeros removed. A blanket "Dewey numbers need three digits"
rule is not safe on its own: the live file already has one value with two
(`30.158`, row 169 of `data/mapping.csv`), which may itself be an old lost zero
worth a look.

**Note D, preview of changes.** Not a safety check in the strict sense, but the
one that makes a spreadsheet upload trustworthy: "37 rows changed, 4 added,
0 removed; 12 now point to a different shelf". It also guards against the partial
file case (see "Whole file or filtered download?").

**Note E, stale download.** Nothing on the server stops one save from
overwriting another: it reads the current file only to keep a copy, then writes
(`lambda/putCsv.mjs:81-107,179-186`). On screen that window is minutes; with a
spreadsheet it can be days. Since the upload is compared against the live file
anyway (note D), a colleague's newer change shows up as an unexpected "changed
back" row. Better: remember when the file was downloaded (in the file name or a
hidden sheet) and warn when the live file has changed since.

## Spreadsheet risks and how each is handled

| Risk | What happens in Excel | Handling |
|---|---|---|
| Lost leading zeros | Opening a CSV turns `000`, `002`, `039.95` into numbers `0`, `2`, `39.95` | Prevent: download as **.xlsx** with every cell stored as text, so Excel keeps them. Detect: check 8 refuses an upload where a value lost its zeros, naming rows. |
| Hebrew encoding | "Save as CSV (comma delimited)" on a Hebrew Windows writes an old encoding; read as UTF-8 the Hebrew becomes `�` | Prevent: .xlsx has no encoding problem; a CSV download should start with the UTF-8 mark so Excel opens it correctly. Detect: check 2 refuses a file containing `�` and says "save as CSV UTF-8 or .xlsx". This matters because every row's Hebrew collection and library names are required: garbled text is *not empty*, so check 9 would pass it. |
| Reordered columns | Columns dragged or sorted out of order | Repair silently: read columns by name (both parsers already do) and write them back in the standard order. |
| Missing or renamed header | Header row deleted, or a column renamed ("Collection") | Refuse with a plain message listing the expected names (check 3). |
| Extra columns | Helper columns the person added | Refuse with the column names, so they are not saved into the live file (today any extra column would be kept: the CSV Editor writes whatever columns the rows have, `admin/components/csv-editor.js:1137`). |
| Reformatted quoted fields | Excel re-quotes commas and quotes in its own way | Already safe: both parsers handle quoted fields and doubled quotes (`admin/components/csv-editor.js:634-667`, `lambda/range-validation.mjs:364-391`, kept equal by parity tests). |
| Line breaks inside a cell | Alt+Enter in a description | Refuse with the row number (check 6); the file format the app uses has no line breaks in cells. |
| Sorted rows | Rows re-sorted by floor or collection | Allowed: row order does not matter to any check. The preview compares by content, not position. |

**On the file format.** An .xlsx download prevents the two worst risks at the
source, and the app already ships the spreadsheet library it would need
(`admin/vendor/exceljs.min.js`, used today by the Errors report,
`admin/components/errors-dashboard/report-export.js:181-200`). Recommendation:
download as .xlsx; accept .xlsx and UTF-8 CSV on upload. The existing "Export CSV"
in the old Location Editor is not a starting point: it writes display labels
("Library", "Collection") instead of column names and only the filtered rows
(`admin/components/full-table-view.js:260-286`), so its file could not be
uploaded back, and #252 hides that editor anyway.

## Two side findings (for separate issues, not this one)

- **A refused save still adds an entry to Version History.** The server keeps a
  copy of the current file *before* it runs the range and shelf checks
  (`lambda/putCsv.mjs:81-107` runs before `109-176`). Ten refused uploads leave
  ten identical copies, and the next good save trims history to the newest 20
  (`lambda/putCsv.mjs:13,189-216`), pushing real older versions out. Checking in
  the browser first (as recommended) makes refused saves rare; fixing the order
  is a small Lambda change.
- **The live file may have one lost leading zero** (`30.158`, see note C).

## Options considered

| | A. Load into CSV Editor (recommended) | B. Separate "Upload file" that saves directly | C. Filtered download with merge |
|---|---|---|---|
| Who | Admins | Admins and editors | Editors |
| New server work | None | None (same save) | Probably a row ID column, a migration |
| Failure display | Existing grid marks + new file checks | All new | All new |
| Main risk | Small: reuses tested gate | A one-click path to replace the live file | Edits landing on the wrong rows |
| Effort | Small to medium | Medium | Large |

Editors can be added later on top of A (whole-file download; the server already
refuses changes outside their range, `lambda/putCsv.mjs:109-142`), once the
messages for those refusals are made readable.

## Draft user story and acceptance criteria (for a follow-up issue)

*Draft only. The owner edits and approves the final acceptance criteria
(WORKFLOW.md step 5).*

**User story.** As an administrator who needs to change many call-number ranges
at once, I want to download the whole mapping as a spreadsheet, edit it in
Excel, and load it back into the CSV Editor, so that I can make bulk changes
with spreadsheet tools and still have every change checked and previewed before
it goes live.

**Acceptance criteria.**

1. *Given* an administrator in the CSV Editor, *when* they press "Download for
   Excel", *then* they get an .xlsx file with all rows and the 14 columns in the
   standard order, and values such as `000` and `039.95` and all Hebrew text
   appear in Excel exactly as in the app.
2. *Given* that file edited in Excel and saved as .xlsx or "CSV UTF-8", *when*
   they upload it, *then* the CSV Editor shows the uploaded rows as unsaved
   changes, and nothing is live until they press Save.
3. *Given* an upload whose columns are in a different order, *when* it loads,
   *then* the columns are put back in the standard order without an error.
4. *Given* an upload with a missing, renamed or extra column, *when* they upload
   it, *then* nothing is loaded and a message names the problem columns and
   lists the expected names.
5. *Given* an upload in which Hebrew text is unreadable, *when* they upload it,
   *then* nothing is loaded and a message says to save as "CSV UTF-8" or .xlsx.
6. *Given* an upload in which a range value lost its leading zeros compared with
   the live file (for example `002` became `2`), *when* they upload it, *then*
   nothing is loaded and the message lists those rows by spreadsheet row number.
7. *Given* a valid upload, *when* it loads, *then* a summary shows how many rows
   were added, removed and changed, and lists separately the rows whose shelf
   code changed; loading needs a confirmation.
8. *Given* an upload that would remove more than a set share of rows, *when* the
   summary shows, *then* it warns plainly that rows will be deleted.
9. *Given* an upload with row problems (empty required field, bad floor, unknown
   shelf on its floor, start after end, duplicate), *when* it loads, *then*
   those rows are marked in the grid as today and Save stays blocked until fixed.
10. *Given* the live mapping changed after the file was downloaded, *when* they
    upload it, *then* they are warned that someone saved in between, before
    anything loads.
11. *Given* an editor-role user, *when* they open the app, *then* they see no
    download or upload controls (version 1 is admin-only).
12. All new text appears in Hebrew and English, and the screens work right to
    left.

**Out of scope for that issue:** any Lambda change; editor-role access; filtered
or per-floor downloads; changing shelves or floor maps.

**Lane:** `admin/`. **Risk:** medium (it feeds the live mapping, through the
existing Save and checks).
