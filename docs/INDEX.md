# Documentation Index

> **Status:** Current · Created 2026-06-10 · Front-door catalog of every doc
> outside `superpowers/`. Hand-maintained — update it when you add, move, or
> retire a doc.

**Start here.** For what's open **today**, read the open GitHub issues
([`issues-plain-language-overview-2026-06-09.md`](issues-plain-language-overview-2026-06-09.md)
is a June 2026 snapshot).
For infrastructure, read [`AWS-INFRASTRUCTURE.md`](AWS-INFRASTRUCTURE.md).
For **feature design history** (specs + plans, one per feature, dated and
self-organized), browse [`superpowers/`](superpowers/) — it is trusted as-is
and not cataloged here.

**Status legend:** **Current** = trust it · **Historical** = finished record,
kept for the archive · **Pinned** = kept at a fixed path because a script,
test or agent doc references it.

## Current — living references (repo: `docs/`)

| Doc | Status | Date | What & why |
|-----|--------|------|------------|
| `01-PROJECT-OVERVIEW.md` | Current | 2026-02-26 | What Primo Maps is and why. |
| `02-REQUIREMENTS.md` | Current | 2026-02-26 | Functional / non-functional requirements. |
| `03-ARCHITECTURE.md` | Current | 2026-02-26 | Serverless architecture reference. |
| `AWS-INFRASTRUCTURE.md` | Current | 2026-11-24 | CloudFront / S3 / CORS configuration. |
| `sandbox/live-blueprint.md` | Current | 2026-12-21 | Blueprint of the live Amazon setup, for building the practice copy (issue 289), from the repo and a read-only export. |
| `sandbox/build-and-remove.md` | Current | 2026-12-22 | How the owner builds and removes the practice copy in Amazon with the two scripts (issue 294). |
| `EDITOR-UI-REQUIREMENTS.md` | Current | 2026-03-04 | Spec of record for the live Location Editor (v2.0). |
| `catch-all-collections.md` | Current | 2026-12-17 | How librarians enter a collection that covers every call number (CP and similar), the decision from #12. |
| `issue-format.md` | Pinned | 2026-12-16 | The work-ready issue format every new issue follows; `CLAUDE.md` points here. |
| `onboarding/NEW-LIBRARY-GUIDE.md` | Current | 2026-12-16 | Guide for another library that wants its own shelf map: Part 1 for the library team, Part 2 for its developer. Review copy: `dashboards/new-library-guide.html`. |
| `audits/2026-12-17-unseen-repeat-failures.md` | Current | 2026-12-17 | Audit for issue 204: how the app runs, and failures that can repeat unseen (refused saves filling Version History, lost concurrent saves, half-finished publishes, no alerts), with draft follow-up issues. |
| `issues-plain-language-overview-2026-06-09.md` | Historical | 2026-06-09 | Plain-language open-issues overview, as of June 2026. Today: the open GitHub issues. |

## Pinned — fixed path, do not move

| Doc | Status | What & why |
|-----|--------|------------|
| `batches.md` | Pinned | WORKFLOW.md regenerates the 3 batching options here. |
| `run-history-insights.md` | Historical | Written by the babysitter `.a5c/processes/cleanup-runs.js`, removed in #202; no longer updated. |
| `audits/2026-05-12-orphan-panel-audit.md` | Pinned | Referenced by a test; investigation record. |
| `audits/2026-05-13-floor-svg-stale-cache.md` | Pinned | Referenced by `.claude/skills/primo-maps-dev/SKILL.md`; investigation record. |

## Dashboards

| Path | What |
|------|------|
| [`dashboards/`](dashboards/) | **Live** HTML dashboard outputs. Built with the global `html-dashboard` skill (static or interactive); the repo carries no engine. See [`dashboards/README.md`](dashboards/README.md). |
| [`archive/dashboards/`](archive/dashboards/) | Archived dated QA dashboards + the old custom `qa-server.py` bridge (superseded by the skill). |

## Figures (referenced by `superpowers/` design docs — kept in place)

| File | Used by |
|------|---------|
| `map_editor_new_layout.png` | `superpowers/specs/2026-05-31-map-editor-side-panel-layout-design.md` |
| `orphan_panel_hebrew_UI_bug.png` | `superpowers/plans/2026-05-12-issue-16-pr2-empty-shelf-ux.md` |
| `primo_maps_issues_mape_editor_feature.pdf` | `superpowers/plans/2026-05-12-issue-16-pr2-empty-shelf-ux.md` |

## Archive — finished history (`docs/archive/`)

| Doc | Status | Date | What |
|-----|--------|------|------|
| `archive/phases/PHASE-1-TASKS.md` | Historical | 2026-02-26 | Phase-1 (Foundation) task breakdown. |
| `archive/phases/PHASE-2-TASKS.md` | Historical | 2026-02-26 | Phase-2 (Admin UI) task breakdown. |
| `archive/phases/PHASE-4-PLAN.md` | Historical | 2026-03-01 | Phase-4 (Auth) plan. |
| `archive/phases/04-PROJECT-PHASES.md` | Historical | 2026-02-26 | Original 5-phase roadmap (all delivered). |
| `archive/handoffs/HANDOFF-2026-05-25-phase-4a.md` | Historical | 2026-05-25 | Session handoff — Phase 4a renames. |
| `archive/handoffs/HANDOFF-2026-05-31.md` | Historical | 2026-05-31 | Session handoff — map-editor side panel. |
| `archive/sessions/2026-06-08-summary.md` | Historical | 2026-06-08 | Session summary (2026-06-08). |
| `archive/qa/2026-05-14-sot-foundation-ui-test.md` | Historical | 2026-05-14 | Manual QA log — SoT foundation UI test. |
| `archive/qa/2026-05-17-sot-foundation-retest.md` | Historical | 2026-05-17 | Manual QA log — SoT foundation retest. |
| `archive/qa/2026-05-17-sot-foundation-test-session.md` | Historical | 2026-05-17 | Manual QA log — SoT foundation test session. |
| `archive/legacy/index.html` | Historical | 2026-02-25 | Legacy "Welcome" splash page; not project docs, kept for the record. |
| `archive/dashboards/` (6 html + bridge) | Historical | 2026-06-11 | Dated QA dashboards + the old custom `qa-server.py` bridge; superseded by the `html-dashboard` skill. See its README. |

## Open items

None outstanding. (`EDITOR-UI-REQUIREMENTS.md` is kept as Current in `docs/`;
the legacy root `archive/` welcome page moved to `archive/legacy/index.html`.)
