# Open tasks

Last updated: 2026-12-17

The order below is the roadmap the owner approved on 2026-12-17 (#260, the suggested order of
work). New ideas are placed into it, not started directly. Items marked *safe* carry
`auto-build: safe` and may run any time, alongside every stage.

## PRs
- #261 (how to enter CP and other collections that cover every call number) — owner: review and merge

## Work in progress
- #198 (should editors edit the shelf table in a spreadsheet and upload it back) — research in progress, PR to follow
- #204 (failures that repeat unseen: endless retries, growing logs) — research in progress, PR to follow

## Next, in order

Stage 0, finish what is almost done
1. #12 (collections that cover every call number, like CP) — close once #261 is merged
2. #198, #204 — above; then follow-up issues from #204's findings

Stage 1, fix what can hurt the live map or its data
3. #256 (Map Editor keeps showing the old map after publishing) — build
4. #27 (load each admin code file under one address only) — build, after #256
5. #241 (order call numbers of different lengths by size, all three copies) — build; then #242 (one ordering in the row check)
6. #205 (refuse floor plans that contain scripts or links) — build
7. #59 umbrella (removing a shelf keeps its entries recoverable): #233, then #234 and #235, then #236 (owner: AWS step) and #237
8. #130 (map-upload helper fixes every floor) and #140 (it keeps every column when rewriting the table) — build
9. #94 (preview versions saved by users whose name is an email address) — build

Stage 2, the test copy of the app
10. #224 (test copy of the app, decided): phase 1, move the built-in Amazon addresses into one settings place — needs its work-ready issue; phase 2, the owner builds the copy from a written guide
11. #54 (after a deploy, check that logged-in routes really work) — build, once the test copy exists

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
- #72 (upload buttons show at once they are working), #124 (a moved range shows on its new floor), #139 (buttons locked during a discard), #149 (user list shows disabled accounts), #238 and #240 (plain language on two screen groups), #243, #247, #248 (screen-reader fixes)

## Other
- #260 (the roadmap) — close once this file is merged
- #148 (running-app checks that need special data) — tracking only, when the chance comes
- A security question waiting for the owner, held outside this public list
