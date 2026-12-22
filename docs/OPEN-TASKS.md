# Open tasks

Last updated: 2026-12-22 (stage 1 half done; the practice copy is being built first, owner 2026-12-21)

The order below is the roadmap the owner approved on 2026-12-17 (#260, the suggested order of
work). New ideas are placed into it, not started directly. Items marked *safe* carry
`auto-build: safe` and may run any time, alongside every stage.

## PRs
- #295 (scripts that build and remove the practice copy in Amazon; into branch sandbox-copy) — owner: merge, then run its practice mode in WSL
- #293 (Location Editor saves again; into sandbox-copy) — paused by the owner: finish and check in the practice copy

## Work in progress
- Branch `sandbox-copy` holds all practice-copy work until the owner merges it into main (owner rule, 2026-12-21)

## Next, in order

Stage 0 is done (2026-12-17).

Stage 1, fix what can hurt the live map or its data
Done and deployed 2026-12-21: #256 (Map Editor shows the new map after publishing), #27 (each
admin code file loads once), #241 and #242 (call numbers ordered by size, one ordering in the row
check), #277 (direct map upload is admin-only), #205 (floor plans checked for unsafe content on
every route).
7. #59 umbrella (removing a shelf keeps its entries recoverable): #233, then #234 and #235, then #236 (owner: AWS step) and #237
8. #130 (map-upload helper fixes every floor) and #140 (it keeps every column when rewriting the table) — build
9. #94 (preview versions saved by users whose name is an email address) — build
9a. #265 (a refused save leaves Version History untouched) — build
9b. #267 (a save never silently erases someone else's newer save) — owner: answer its two questions, then build
9c. #269 (publishing either finishes or says truthfully what happened) — owner: decide the publish time limit, then build
9d. #270 (the staging lock is safe against two admins and frees itself) — owner: choose 1 or 7 days, then build

Stage 2, the test copy of the app
10. #282 umbrella (the practice copy, started 2026-12-21 ahead of #59): done on sandbox-copy — one settings place for the server (#283) and for the staff app (#284), the written blueprint of the live setup (#289); next — the build script (#294, PR #295), then fill in the copy's addresses and deploy to it with a deploy-tool target for the copy, copy the data, a Primo sandbox add-on build, a first-day checklist
11. #54 (after a deploy, check that logged-in routes really work) — build, once the test copy exists
11a. #271 (the owner gets an email when the app keeps failing) — owner: choose where alerts go; the AWS part is the owner's

Stage 3, one editor, clear roles, a staff manual
12. #189 umbrella (one visual editor): #249 (design), #250 (tabs per role), #251 (edit a whole collection at once), #252 (hide the old Location Editor)
13. #78 umbrella (plain library language): #239 (ranges and table editor, after #189)
14. #141 umbrella (keyboard and screen reader): #244, then #245; #246
15. #85 (warn when an uploaded floor plan looks like the wrong file) and #52 (record who published which files and when) — build
16. #226 umbrella (staff manual and Help button): #253, then #254

Stage 4, other libraries can onboard (design may start alongside stage 3)
17. #259 (several libraries per copy, a practice copy, a neutral setup kit) — owner: choose the build order

Stage 5, weekly check against Alma
18. #8 umbrella: #229 (design), #230 (comparison), #231 (owner: schedule and key), #232 (page in the app)

Safe, any time
- #266 (Map Editor says why a save was refused), #268 (the wizard never adds an entry twice)
- #72 (upload buttons show at once they are working), #124 (a moved range shows on its new floor), #139 (buttons locked during a discard), #149 (user list shows disabled accounts), #238 and #240 (plain language on two screen groups), #243, #247, #248 (screen-reader fixes)

## Other
- Spreadsheet editing (recommendation in docs/superpowers/specs/, closed #198) — build small after #189, if the owner schedules it
- Call number 30.158 in the live table may have lost a leading zero — a librarian to check
- Complaint 2026-12-21: copies of a book with call number 892.43 are in reading room 2B in Alma,
  but the shelf table has 892.4 only in reading room 2A, so no map button — a librarian to check
  where the copies stand (fix Alma, or add a 2B row)
- #291 (the Location Editor cannot save in live) — fix paused in PR #293, to finish in the practice copy
- #292 (error replies from the server address lack the CORS header) — owner: the Amazon setting
- #148 (running-app checks that need special data) — tracking only, when the chance comes
- Security questions waiting for the owner, held outside this public list
