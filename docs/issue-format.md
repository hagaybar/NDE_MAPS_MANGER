# The work-ready issue format

Agents start, build and sometimes merge work based on what an issue says, and the owner can't read
every issue. So every issue says, in a fixed way, what "done" means, which part of the repo it
touches, how risky it is, what it depends on, and what the owner must decide first. Every agent
writes new issues this way (owner, 2026-12-15, issue 227). The same format is kept as a shared
template in the owner's factory repo, so all the work repos stay in step.

## The parts, in this order

1. **Title:** the outcome in plain words, not the technique.
2. **Why:** one or two plain sentences on what changes for the people who use this project
   (library staff editing the maps, patrons looking for a book, the owner as operator).
3. **Done when:** a short checklist. Each item is something a test or a person can verify. It is
   the draft acceptance criteria (AC) that `WORKFLOW.md` asks the owner to approve.
4. **Lane:** which part of the repo the work stays in, by this repo's lane names (`CLAUDE.md`,
   "Lanes"): `admin/`, `lambda/`, `docs/`, or `*` for the whole repo. Write `*` if it touches files
   at the top level or several lanes.
5. **Risk:** `Risk: low`, `Risk: medium` or `Risk: high`, with a one-line reason. Use **low** only
   if **all** of these hold:
   - it doesn't touch production (deploys, production data, scheduled production jobs, published
     packages);
   - it doesn't touch build, dependency or deploy files (`package.json`, lock files, deploy scripts
     such as `deploy-staging-lambdas.sh`);
   - it doesn't touch the rule books (`CLAUDE.md`, `AGENTS.md`, `WORKFLOW.md`, `.claude/`,
     `.github/`, pre-commit and secret-scan config);
   - it fits one pull request of under about 400 changed lines and 20 files;
   - it is easy to undo.
6. **Order:** `Blocked by #N` or `Blocks #N`, with exactly these words, and only for a real
   dependency. Otherwise write `Any order`. Don't use the words "blocks" or "blocked by" anywhere
   else in the issue.
7. **Decide first:** every choice the owner must make before work starts, written as options (A,
   B…) with a recommendation and its reason. Write "nothing" if there is nothing to decide.
8. **Out of scope:** what the work must not touch. Always include the test answer keys unless the
   issue is about them. Here: `admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/` (the shared
   parity fixtures), `e2e/fixtures/` and the screenshot baselines in `e2e/tests/__screenshots__/`.

## Rules that go with it

- **`auto-build: safe`** goes on only when the risk is low, "Decide first" is empty, the order is
  `Any order`, and the repo's own conditions in `CLAUDE.md` ("Auto-build") also hold. The
  `auto-build: approved` label is the owner's alone.
- **Too big for one pull request:** split it. The parent becomes an umbrella issue that lists its
  pieces as a checklist and is never built itself.
- **Once work starts, the issue text is frozen.** Changes and findings go in comments. A board that
  auto-merges treats an issue edited after work began as untrusted.
- **One issue, one pull request.** It closes exactly that issue (`WORKFLOW.md`, HR6).
- **Plain language throughout.** The owner reads these cold, days later.

## Skeleton

```markdown
**Why:** …

**Done when:**
- [ ] …

**Lane:** `admin/`
**Risk: low**: …
**Order:** Any order
**Decide first:** nothing
**Out of scope:** …; the test answer keys (`admin/__tests__/fixtures/`, `lambda/__tests__/fixtures/`, `e2e/fixtures/`, `e2e/tests/__screenshots__/`).
```

Issues written before 2026-12-16 were brought to this format once (issue 227): the new parts are
at the top, and the earlier text is kept below under "Earlier description".
