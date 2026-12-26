# ProofHire: notes for Claude

**Read `HANDOFF.md` first.** It holds the full history: what was fixed and why, test and persona results, the agreed brand and
design system, the TODO list in priority order, and environment quirks (the local PostgreSQL install is broken; use `dev-tools/pg`).

Quick rules:
- npm, not pnpm. `api/` = Express + TS + Postgres (plain SQL); `web/` = Next.js 16 + Tailwind v4 + shadcn + motion.
- Next.js 16 has breaking changes: read `web/node_modules/next/dist/docs/` before writing Next code (see `web/AGENTS.md`).
- AI output is decision support only. Never add anything that auto-rejects or auto-advances a candidate.
- Brand: dark-first. Bronze and sand are never text on light backgrounds (contrast). Tokens are in `web/app/globals.css` (`@theme inline`).
- Run tests with the dev Postgres on port 5544: `cd api && TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5544/proofhire_test npx jest`.
- Ask the owner before committing or pushing.
