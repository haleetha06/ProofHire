# Browser tests (Playwright)

End-to-end tests for ProofHire in **Chromium, Firefox and WebKit**, each at **desktop** and **375 px phone** size
(six projects). They drive the real website and API and check the results in the database.

They run against their **own copy of the app**, never the one you use by hand:

| | Port | Notes |
|---|---|---|
| API | 4100 | `NODE_ENV=test` (high rate limits, no console email), AI and email keys empty: the mock AI grades |
| Website | 3100 | a second build in `web/.next-e2e`, pointed at port 4100 |
| Database | `proofhire_e2e` | **emptied before every run**. The setup refuses any database whose name doesn't end in `_e2e` |

Playwright starts both servers itself (or reuses them if they're already up) and stops them afterwards.
All accounts and candidates are `@example.com`.

## One-time setup

```bash
cd e2e && npm install && npx playwright install chromium firefox webkit
# Database (dev Postgres from dev-tools/pg on port 5544)
psql postgres://postgres:postgres@localhost:5544/postgres -c "CREATE DATABASE proofhire_e2e"
cd ../api && DATABASE_URL=postgres://postgres:postgres@localhost:5544/proofhire_e2e npx tsx scripts/migrate.ts
```

Build the e2e copy of the website (again after any change in `web/`):

```bash
cd web && NEXT_DIST_DIR=.next-e2e API_ORIGIN=http://localhost:4100 npm run build
```

PowerShell: `$env:NEXT_DIST_DIR='.next-e2e'; $env:API_ORIGIN='http://localhost:4100'; npm run build`

## Running

```bash
cd e2e
npx playwright test                              # everything, all six projects (~5 minutes)
npx playwright test --project=chromium           # one browser
npx playwright test tests/candidate.spec.ts      # one file
npx playwright show-report                       # the HTML report from the last run
```

Set `E2E_DATABASE_URL` to use another database (its name must still end in `_e2e`).

## What is covered

| File | What |
|---|---|
| `fixes.spec.ts` | The persona fixes: leave warning (Back/Cancel/OK/twice/after saving/Forward, links, refresh, close tab), Start error, focus moves and ring, timer, right-to-left text, connection message, login error, Copy, plain errors |
| `recruiter.spec.ts` | Sign up → job → generate → edit → approve → invite → review → override → undo → advance → hold → reject, checked in the database and audit log; no sideways scrolling on phones |
| `candidate.spec.ts` | Start, autosave, refresh, offline and back, submit offline, time running out (open tab, and closed tab via the server sweep), two tabs |
| `invites.spec.ts` | New link, revoke, restore, restore a started session, expired links, mistyped links |
| `security.spec.ts` | Another recruiter can't read or change anything; logged-out calls refused; CSRF header required; logout ends copied cookies and bearer tokens; script tags in every text field stay text |
| `accessibility.spec.ts` | axe (WCAG 2.1 A/AA) on 17 pages and states; the recruiter and candidate flows by keyboard only |
| `load.spec.ts` | 50 candidates saving and double-submitting at once: nothing lost, duplicated or mixed up |

API-only checks (cross-recruiter access, CSRF, load, the server sweep) run in the `chromium` project only; the
browser doesn't change the result.

## Known problems and flaky tests

- `KNOWN` in `accessibility.spec.ts` lists the axe violations present today (landing page and badge contrast, left
  for the redesign). A new violation fails the test, and so does a fixed one that is still listed, so the list
  can't go stale.
- If a bug is found and not fixed yet, mark the test with `test.fail(condition, 'why')` rather than deleting it:
  when the bug is fixed Playwright reports "expected to fail, but passed", and the line can go.

## In CI

The `e2e` job in `.github/workflows/ci.yml` runs on every pull request and push to main: Chromium and WebKit, at
desktop and phone size (`--project=chromium --project=chromium-phone --project=webkit --project=webkit-phone`).
It is in the `needs` list of "PR checks passed", so a failing browser test blocks the merge. Firefox runs locally.
If something fails, the HTML report (screenshots and traces of test data) is uploaded as an artifact for 7 days.
