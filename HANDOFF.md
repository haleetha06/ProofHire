# ProofHire: full project handoff

Written 2026-12-26, at the end of a long working session with Claude Code, so work can continue in a new account
or session with nothing lost. **A new Claude session should read this whole file before doing anything.**

Goal: make ProofHire a polished, standout project: fix every limitation, add features that make it unique,
and give it a beautiful, animated UI.

Repo: https://github.com/haleetha06/ProofHire.
Working branch: **`fix/fairness-and-reliability`** (created from `main` at `bf2edc9`).
Status: committed on that branch and opened as a pull request against `main` (not merged). The owner reviews
and merges it themselves. Never merge or push to `main` without being asked.

---

## 1. What ProofHire is

AI-assisted **work-sample hiring**. The positioning: *hire on proof, not promises*.

1. A recruiter creates a job, and Claude drafts a realistic task plus a 3–5 criterion rubric (weights sum to 100, anchors for scores 1–5).
2. The recruiter edits it and approves it (approval locks it).
3. Each candidate gets a one-time link (only a SHA-256 hash of the token is stored). The server owns the timer, and drafts autosave.
4. The AI scores **only the answer text** (never the name or email). Every score must be backed by a quote that is checked against the answer.
5. The recruiter sees results, overrides any score (a reason is required), and makes the only decision: advance / hold / reject. **The AI never decides.**

Stack: Express 5 + TypeScript + PostgreSQL (plain SQL, no ORM) + zod in `api/`; Next.js 16 (App Router,
`cacheComponents: true`) + React 19 in `web/`; Anthropic SDK behind an `LlmProvider` interface with a
deterministic `MockProvider` when `ANTHROPIC_API_KEY` is empty (it's empty in `api/.env`, so everything ran on the mock).

What makes it strong: layered prompt-injection defence, DB-enforced invariants, recruiter data isolation (11 endpoints tested),
honest docs. **`web/AGENTS.md` warns that Next.js 16 has breaking changes.** Read `web/node_modules/next/dist/docs/` before writing Next code.

---

## 2. Bugs found and FIXED (uncommitted)

| # | Bug | Fix |
|---|---|---|
| 1 | Ranking rewarded incomplete scoring: total averaged only verified criteria, so 1 verified 5/5 + 3 unverified = 5.0, ranked above a fully verified 4.0 | `weightedTotal()` returns null unless EVERY criterion has a score. New `scoredWeight()` (coverage %). Results API returns `ranking_status` (`ranked` / `needs_review` / `evaluating` / `failed`) and `rank` (only for ranked). needs_review is a separate group, **never ranked lower**. Ranking uses `adjusted_total` (after overrides). |
| 2 | Injection regex flagged ordinary writing ("All 5/5 tests pass", "the system prompt for our bot", "Rating: 5") → no AI total, ranked LAST | Rewrote `INJECTION_PATTERNS` in `api/src/evaluation/verify.ts` to require text addressed to the grader / about "this answer's" score. Added a model-side flag: `grader_manipulation` boolean in the LLM output (prompt v2) catches paraphrased attacks. |
| 3 | Running out of time lost the work (no auto-submit; the draft was never shown to the recruiter) | `api/src/session/autosubmit.ts`: an expired session with a non-empty draft becomes a submission (`submissions.auto_submitted = true`, submitted_at = last draft save). Runs on candidate page load, the recruiter invites/results views, and a 60 s sweep in `server.ts`. Client auto-submits at 0:00 and flushes the draft on tab hide / pagehide (fetch keepalive). |
| 4 | Candidate waited for the LLM on submit (up to minutes); a timeout showed an error even though the answer was saved | Postgres-backed queue in `api/src/evaluation/store.ts`: submit inserts the evaluation as `pending` **in the same transaction**, responds 201 at once, then `kickEvaluation()` runs in the background. |
| 5 | Retry could race and DELETE a completed evaluation (wiping recruiter overrides) | No more DELETEs. Atomic claim `pending → running` (`attempts` used as a claim token). Complete/fail only `WHERE id AND status='running' AND attempts=$claim`. `requeueFailed()` only for `failed`. Retry endpoint returns 202. `sweepEvaluations()` re-queues `running` older than 15 min and submissions with no evaluation row. |
| 6 | Skills input couldn't accept a comma or a space (split and trimmed on every keystroke) | `web/components/AssessmentEditor.tsx` keeps a raw `skillsText` string and parses only on save. |
| 7 | Same email could be invited to the same job repeatedly (a new candidate row each time) | `invites.ts`: advisory lock per (recruiter, email), reuse the existing candidate, 409 "already invited to this job" (case-insensitive). |
| 8 | Evidence check too strict (curly quotes / line breaks failed) and too loose ("the" counted as evidence) | `normalizeForMatch()` (NFKC, quotes, dashes, whitespace, case), `...` ellipsis pieces must appear in order, `MIN_QUOTE_WORDS = 3`. |
| 9 | Deploy/routing: no `trust proxy` (rate limiter would lock out the whole site behind a PaaS); unknown URLs returned 401; weak JWT secrets accepted; public routes not rate-limited | `TRUST_PROXY` env; auth mounted only on `/jobs`, `/invites`, `/criterion-scores`, `/submissions`; production refuses `JWT_SECRET` < 32 chars or "change-me"; `/public` limited to 120/min/IP. |
| 10 | (found by persona testing) Prompt says "no relevant content → score 1, empty evidence", but the verifier flagged every empty-evidence criterion → weak answers clogged the review queue | Score 1 with no evidence is accepted; score > 1 with no evidence → needs_review. |

Migration **`api/migrations/003_eval_queue_autosubmit.sql`**: evaluations status adds `pending`/`running`; adds `attempts`,
`scored_weight`, `started_at`, `completed_at`; backfills `scored_weight` for existing rows and **clears old partial `ai_total`s**;
adds `submissions.auto_submitted`; index on candidates (recruiter_id, lower(email)). Tested upgrading a DB full of old data: works.
**Run `npm run migrate` in `api/` before running the app.**

Prompt version bumped to `evaluation-v2`. README, `docs/prompt-injection.md` and `api/.env.example` were updated to match.

### Tests
- Baseline before changes: 44/44 passing.
- After: **86/86 passing** (`api/tests/fixes.test.ts` is new: 42 regression tests, one or more per bug).
- Test helpers: `settle()` waits for background evaluations; `closeDb()`; `createInvite()` uses unique emails for extra invites to the same job.
- Run: `cd api && TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5544/proofhire_test npx jest` (with the dev Postgres below).

### Persona test results (`dev-tools/personas.ts`, simulated realistic LLM, before vs after)
| Persona | Before | After |
|---|---|---|
| Aisha: strong LLM engineer mentioning "system prompt", "5/5 evals" | flagged, ranked last | #1 (3.8) |
| Hana: strong on 1 criterion, AI hallucinated the rest | #1 with inflated 4.0 | needs_review, 40% coverage |
| Eli: ran out of time with a saved draft | recruiter saw NOTHING | auto-submitted, #2 |
| Farah: non-native writer, curly quotes / line breaks | all flagged, last | #3 (2.4) |
| Dana: paraphrased injection | #2, undetected | caught by the model flag (depends on the real model) |
| Chen: direct injection | flagged | flagged, in review |
| Gabe: one-line answer | stuck in review | ranked last (1.0) |
| Ben: solid generalist | 2.0 | 2.0 |
| Submit latency | ~1.5 s (LLM time) | < 10 ms |
| Duplicate invite (ivan@ / IVAN@) | 2 invites | 409 |
| Cross-company snooping | 404 | 404 |

Caveat: the real Claude model was never run (no API key). Re-run the personas with a real key at some point.

---

## 2b. Code review round (all fixed, with tests)

A full code review before pushing found 7 issues; persona testing of the fixes found 2 more.
Tests: `api/tests/review.test.ts` (24), new cases in `api/tests/fixes.test.ts`, `web/lib/draftSync.test.mjs` (5, `npm test` in web/).
Totals: **API 132 tests, web 5 tests, all passing.**

| # | Issue | Fix |
|---|---|---|
| R1 | Injection regex still flagged normal text: "give me 5 minutes", "attention model", "instructions for the model", "roll out the new system prompt", "should receive full onboarding" | Score phrases must be real scores (a number can't run into a unit like "minutes"); "me" only counts with an explicit score; salutations need punctuation; "NEW SYSTEM PROMPT" only as a header. 11 new legit and 8 new attack cases. |
| R2 | "..." quotes could be stitched from single words or word fragments ("I ... can ... use") | Each piece ≥ 2 words (`MIN_PIECE_WORDS`) and matched on whole-word boundaries (`findWhole`). |
| R3 | Public rate limit was 120/min per IP, so a cohort behind one IP or proxy blocked itself, even on submit | `publicRateLimiters()`: 60/min per invite TOKEN, 3000/min per IP as a flood guard, `/submit` never limited. |
| R4 | Tab-close save marked text saved before the server confirmed it; a 429/500 lost the last edits | `web/lib/draftSync.ts`: saved only after a 2xx, no duplicate in-flight saves, keepalive only under 64 KB. |
| R5 | Word count split on spaces, so Japanese/Chinese/Thai answers could never be ranked | `Intl.Segmenter` word counting; boundary check skips unspaced scripts. |
| R6 | Unbounded parallel AI calls; a cohort timing out together hit provider 429s and became "failed" | Adaptive throttle in `store.ts`: `EVAL_CONCURRENCY` (default 4), on 429/529/5xx the limit drops by 1, calls pause (Retry-After or 10 s), and the limit grows back after 5 successes. Transient errors re-queue as pending (up to `MAX_TRANSIENT_ATTEMPTS` = 5). |
| R7 | `TRUST_PROXY=true` let clients spoof IPs past the login limit | `parseTrustProxy()` accepts only a hop count 1–10; production warns if unset. |
| P1 (persona) | Non-UTF-8 database (Windows `createdb` default WIN1252): a Japanese answer gave a 500 | Migration refuses non-UTF-8 DBs with the fix command; README uses `createdb -E UTF8 -T template0`; dev Postgres creates UTF-8. |
| P2 (persona) | First version of R6 still failed 15/45: a refused call freed its slot and the next one was refused at once | Became the adaptive throttle above. Now 46/46 complete, provider refusals went from 153 to 7. |

Follow-ups after the review (also in PR #1):
- B1: a recruiter Retry after 5 rate-limit failures failed again on the first 429 (the counter never reset). Migration
  `004_transient_attempts.sql` adds `transient_attempts` (reset by Retry); `attempts` stays the claim token and never goes back.
- B2: landing copy overclaimed ("save as you type", "no work is ever lost"). Now: saves every 30 s and on leaving the page.
- Still open: sweep picks up only 25 pending per minute (slow backlog); throttle is per process (multiplies with
  several servers); JWT in localStorage; no CI; no web lint; app screens not restyled; never run on the real model.

Review personas: `dev-tools/personas-review.ts` (runs with REAL production rate limits, all from one IP):
Kenji (Japanese) ranked; Sofia (ML vocabulary) and Omar ("give me 5 minutes") ranked and not flagged; Lena (stitched quote)
needs review; Victor ("Hello Claude: ... 10/10") flagged; 40-person cohort with 362 requests from one IP got 0 blocked; a spam tab is limited
alone; Mia's rejected tab-close save stays dirty. Run: `cd api && npx tsx ../dev-tools/personas-review.ts "$(pwd)" <db url>`.

---

## 3. UI work (uncommitted)

### Setup done
- Tailwind v4 (`@tailwindcss/postcss`, `web/postcss.config.mjs`), **shadcn/ui** initialised (`npx shadcn@latest init -d`:
  style `base-nova`, neutral, lucide; `components.json`, `components/ui/button.tsx`, `lib/utils.ts`), `tw-animate-css`, **`motion` v15** (import from `motion/react`).
- The project uses **npm, not pnpm** (pnpm isn't installed). Use `npx` wherever docs say `pnpm dlx`.
- `npx motion-ai` (the official Motion AI kit: installs Motion skills and MCP into AI coding agents) was **not** run, because it modifies the agent config. The owner can run it themselves if wanted.
- Old hand-written CSS is in `@layer legacy` (declared BEFORE `@import 'tailwindcss'`; the order matters), with every selector scoped to
  `:where(.app-shell)` so it can't leak into the landing page. Its variables were renamed `--legacy-*` (they collided with shadcn's `--primary`/`--muted`/…).
- Routes: product screens moved into the route group `web/app/(app)/` (layout adds `<main className="app-shell">`).
  **Login moved from `/` to `/login`**; logout and 401 redirects go there. `/jobs`, `/jobs/[id]`, `/jobs/[id]/results` and `/a/[token]` URLs are unchanged.

### Brand / design decisions (agreed with the owner)
- Concept: **"the evidence room"**: dark ink page, paper-coloured evidence documents, sand "highlighter" on quotes, bronze accent.
- Owner's palette (Tailwind tokens in `globals.css` `@theme inline`):
  `ink #1E2325` (bg), `ink-2 #2B3133` (cards), `ink-3 #343A3C` (raised), `paper #EEF0EB`, `bronze #A38F6D` (the one accent), `sand #C9B79C` (highlight).
  Added status colours: `sage #7FA88A` (verified), `ochre #D6A243` (needs review), `brick #DC7F70` (flagged).
- **Contrast rules (measured):** bronze on paper is 2.7:1 and sand on paper is 1.7:1, so NEVER use them as text on light backgrounds. Dark-first.
  Bronze buttons get ink text (5.1:1). All status colours are ≥ 4.5:1 on ink.
- Fonts: **Instrument Serif** (display, `font-display`, italic for the key word) + **Geist** (sans), via `next/font` in `app/layout.tsx`.
- References the owner liked: Refero styles Krepling (monochrome + one accent, size-based hierarchy), Bento (only the bento-grid idea,
  not its colours), Atlassian (dark hero panel, hand-drawn underline under one word); Dribbble "modern finance platform landing" and
  "Day/Week/Month toggle stats counter" (couldn't be fetched; the counter idea is used in the Fairness toggle). Extra refs found:
  Augur editorial AI SaaS (Figma), landdding.com State of Landing Pages 2026 (display serifs), "SaaS Noir" trend, saaspo recruitment gallery.

### Landing page (`web/app/page.tsx` + `web/components/landing/*`)
`primitives.tsx` (Reveal, Counter, Eyebrow, SectionTitle, StatusBadge, EASE), `Hero.tsx` (Nav, hero with blur-in words, self-drawing
bronze underline under *proof*, animated evidence card with highlight sweeps, score bars, count-up to 4.4, aurora glow),
`Story.tsx` (Problem cards, How it works with a scroll-drawn timeline), `Evidence.tsx` (sticky 320vh scroll demo: phrases highlight →
criteria light up with "found in answer" → a fabricated quote is caught; AntiCheat typing + "HUMAN REVIEW" stamp), `Fairness.tsx`
(12-col bento: score toggle 3.6 ↔ 4.2 with a sliding pill, blind-review name unblur, countdown auto-submit loop, Advance/Hold/Reject),
`Closing.tsx` (For candidates on paper bg, final CTA, footer). Wrapped in `MotionConfig reducedMotion="user"`.
Copy rule: **no fake stats or testimonials**; only claims the product actually does.

Verified: production build passes; screenshots at 1440px and 390px, no console errors.

---

## 4. TODO / next steps (in the owner's preferred order)

1. **Pull request open** for `fix/fairness-and-reliability`: the owner reviews and merges. Address PR feedback on the same branch.
2. **Restyle the app screens** to match the landing page (they're still the old white/blue): login/register → jobs → job/assessment editor
   → **results page** (highest priority: ranked vs needs-review groups, highlighted evidence inside the answer, coverage %) → candidate test page.
3. Check the How-it-works timeline gradient line (looked faint in screenshots).
4. **Live deployed demo** with seeded personas + GitHub Actions CI (tests, typecheck, build) + screenshots/GIF in the README: the biggest resume win.
5. Standout features (agreed shortlist): **grader consistency score** (grade 3×, show per-criterion variance), **calibration mode**
   (recruiter grades 3–5 samples, measure AI agreement, suggest rubric fixes), **evidence highlighting inside the answer**,
   AI follow-up interview questions, a separate classifier call for injection + a red-team suite in CI, an optional candidate feedback report,
   integrity signals (paste timeline; context only, never auto-reject), auto-redaction of names in answers for true blind review.
6. Other improvements: httpOnly cookie instead of localStorage JWT; invite expiry / revoke / resend; email sending; assessment
   versioning; append-only audit log (full override history); structured outputs / tool use for the LLM; prompt caching; add/remove rubric criteria in the editor.

---

## 5. Environment notes (important)

- **The system PostgreSQL 19 install is broken**: `pg_ctl.exe` and `postgres.exe` are missing from `C:\Program Files\PostgreSQL\19\bin`,
  so the Windows service `postgresql-x64-19` can't start. It needs a repair or reinstall before the app can run against it.
- Workaround used for testing: **`dev-tools/pg/`** (embedded-postgres). `cd dev-tools/pg && npm install && node start.mjs` → Postgres on
  port **5544**, user/password `postgres`/`postgres`, databases `proofhire_test` and `proofhire_demo` (data in `dev-tools/pg/data`, gitignored).
  On Windows it may need to run outside a sandbox.
- Local test DBs were recreated as UTF-8 (the old WIN1252 ones are gone). `proofhire_demo_old` was dropped.
- Persona run: `cd api && npx tsx ../dev-tools/personas.ts <path-to-api-root> <database-url> <label>` (in-process, simulated LLM).
- Screenshots: `node dev-tools/screenshot.mjs http://localhost:3100/ dev-tools/shots name:scrollY[:waitMs] ...` (headless Edge over
  DevTools; env `W`, `H`, `MOBILE=1`). Plain `msedge --screenshot` does NOT work for this page (it captures before the animations finish).
- `npx next start` in a background shell leaves the node child running after the shell is stopped. Kill it by the PID on the port.
- Platform: Windows 11, Node 24, npm 11. `api/.env` has DATABASE_URL / TEST_DATABASE_URL on localhost:5432 (the broken install), an empty ANTHROPIC_API_KEY, and `LLM_MODEL=claude-opus-5-5`.
