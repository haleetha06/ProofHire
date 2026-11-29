# ProofHire web

Next.js (App Router) frontend. See the [root README](../README.md) for setup.

- `app/page.tsx` - recruiter login/register
- `app/jobs/` - job list, job detail (assessment editor + invites), results
- `app/a/[token]/` - candidate assessment page (timer is display-only)
- `lib/api.ts` - fetch wrapper that adds the JWT
