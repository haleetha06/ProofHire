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

## Known failures (marked, not hidden)

Bugs these tests found are kept visible without turning the suite red:

- `test.fail(...)` in `candidate.spec.ts`: Safari loses text typed just before a refresh; Firefox offline shows a
  stale cached "Start assessment" screen. When one is fixed, Playwright reports "expected to fail, but passed":
  delete the `test.fail` line.
- `KNOWN` in `accessibility.spec.ts`: axe violations present today. A new violation fails the test, and so does a
  fixed one that is still listed (so the list can't go stale).

## Adding to CI (suggestion; `.github/workflows` is unchanged)

A third job in `ci.yml`, after the API and web jobs pass:

```yaml
  e2e:
    name: Browser tests (Playwright)
    needs: [api, web]
    runs-on: ubuntu-latest
    timeout-minutes: 30
    services:
      postgres:
        image: postgres:17
        env: { POSTGRES_USER: postgres, POSTGRES_PASSWORD: postgres, POSTGRES_DB: proofhire_e2e }
        ports: ['5432:5432']
        options: --health-cmd "pg_isready -U postgres" --health-interval 5s --health-retries 10
    env:
      E2E_DATABASE_URL: postgres://postgres:postgres@localhost:5432/proofhire_e2e
      CI: true
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24 }
      - run: npm ci
        working-directory: api
      - run: npx tsx scripts/migrate.ts
        working-directory: api
        env: { DATABASE_URL: postgres://postgres:postgres@localhost:5432/proofhire_e2e }
      - run: npm ci && npm run build
        working-directory: web
        env: { NEXT_DIST_DIR: .next-e2e, API_ORIGIN: http://localhost:4100 }
      - run: npm ci && npx playwright install --with-deps chromium firefox webkit
        working-directory: e2e
      - run: npx playwright test
        working-directory: e2e
      - uses: actions/upload-artifact@v4
        if: failure()
        with: { name: playwright-report, path: e2e/playwright-report, retention-days: 7 }
```

Notes for CI:
- `CI=true` drops to 2 workers; the full run takes about 5-8 minutes on a standard runner. To keep pull requests
  fast, run `--project=chromium --project=webkit-phone` on every PR and all six nightly (`schedule:`).
- `E2E_DATABASE_URL` is read by `tests/env.ts`; Playwright hands it to the API it starts as `DATABASE_URL`.
- Cache `~/.cache/ms-playwright` keyed on `e2e/package-lock.json` to skip the browser download (~400 MB).
- Reports are uploaded only on failure; they can contain screenshots of test data only.
