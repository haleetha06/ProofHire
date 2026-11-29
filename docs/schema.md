# Schema notes

Migrations: `api/migrations/*.sql`, applied in order by `npm run migrate`. Applied files are tracked in `schema_migrations`.

```mermaid
erDiagram
  recruiters ||--o{ jobs : owns
  recruiters ||--o{ candidates : owns
  jobs ||--o| assessments : has
  assessments ||--o{ invites : "taken via"
  candidates ||--o{ invites : receives
  invites ||--o| submissions : "at most one"
  submissions ||--o| evaluations : "at most one"
  evaluations ||--o{ criterion_scores : contains
```

## Why each constraint exists

| Constraint | Reason |
|---|---|
| `UNIQUE (lower(email))` on recruiters | One account per email, case-insensitive |
| `assessments.job_id UNIQUE` | MVP: one assessment per job; upsert target for regeneration |
| `assessments.status CHECK (draft, approved)` | Every UPDATE adds `AND status='draft'`, so approved rows can't change, even under concurrent requests |
| `invites.token_hash UNIQUE` | Lookup by hash; the raw token is never stored |
| `UNIQUE (assessment_id, candidate_id)` | No double invites for the same candidate record |
| `submissions.invite_id UNIQUE` | **The** duplicate-submission guard. The API also locks the invite row (`FOR UPDATE`), but the constraint is the final authority |
| `criterion_scores.ai_score CHECK 1–5` (nullable since 002) | Clamped values only; NULL when the model skipped the criterion |
| `CHECK ((override_score IS NULL) = (override_reason IS NULL))` | An override can't exist without a reason, even if someone bypasses the API |
| `ON DELETE CASCADE` on all child FKs | Deleting a recruiter or candidate removes their data (groundwork for data deletion) |

## PII boundary

Candidate name and email live **only** in `candidates`. `evaluateAndStore()` loads its input with a query over
`submissions → invites → assessments`, which never touches `candidates`. Its `EvaluationInput` type has no identity fields.
