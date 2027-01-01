# ProofHire: notes for Claude

**If `HANDOFF.md` exists in your checkout, read it first.** It's the owner's local working notes (gitignored, never commit it):
what was fixed and why, test and persona results, the brand and design system, the TODO list, and environment quirks. Without it:
the local PostgreSQL install is broken, so use `dev-tools/pg` (port 5544).

Quick rules:
- npm, not pnpm. `api/` = Express + TS + Postgres (plain SQL); `web/` = Next.js 16 + Tailwind v4 + shadcn + motion.
- Next.js 16 has breaking changes: read `web/node_modules/next/dist/docs/` before writing Next code (see `web/AGENTS.md`).
- AI output is decision support only. Never add anything that auto-rejects or auto-advances a candidate.
- Brand: dark-first. Bronze and sand are never text on light backgrounds (contrast). Tokens are in `web/app/globals.css` (`@theme inline`).
- Run tests with the dev Postgres on port 5544: `cd api && TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5544/proofhire_test npx jest`.
- Ask the owner before committing or pushing.
