-- 001_init: core schema for ProofHire.
-- gen_random_uuid() is built into PostgreSQL 13+.

CREATE TABLE recruiters (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Case-insensitive uniqueness on email.
CREATE UNIQUE INDEX recruiters_email_unique ON recruiters (lower(email));

CREATE TABLE jobs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recruiter_id UUID NOT NULL REFERENCES recruiters(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX jobs_recruiter_idx ON jobs (recruiter_id);

-- One assessment per job (MVP; versioning is a "Later" item).
CREATE TABLE assessments (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id             UUID NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  skills             JSONB NOT NULL,
  task_title         TEXT NOT NULL,
  instructions       TEXT NOT NULL,
  time_limit_minutes INT  NOT NULL CHECK (time_limit_minutes BETWEEN 5 AND 480),
  rubric             JSONB NOT NULL,           -- validated by zod before insert/update
  model              TEXT NOT NULL,            -- which LLM generated the draft
  prompt_version     TEXT NOT NULL,
  approved_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Candidate identity lives ONLY here. The evaluator never reads this table.
CREATE TABLE candidates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recruiter_id UUID NOT NULL REFERENCES recruiters(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX candidates_recruiter_idx ON candidates (recruiter_id);

CREATE TABLE invites (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id  UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  candidate_id   UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  token_hash     TEXT NOT NULL UNIQUE,         -- sha256 of the token; raw token is never stored
  started_at     TIMESTAMPTZ,
  deadline       TIMESTAMPTZ,                  -- set by the SERVER on start
  draft_text     TEXT,
  draft_saved_at TIMESTAMPTZ,
  final_status   TEXT CHECK (final_status IN ('advance', 'hold', 'reject')),  -- set only by recruiter
  decided_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, candidate_id)
);
CREATE INDEX invites_assessment_idx ON invites (assessment_id);

CREATE TABLE submissions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id    UUID NOT NULL UNIQUE REFERENCES invites(id) ON DELETE CASCADE,  -- UNIQUE = no duplicates
  answer_text  TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE evaluations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id       UUID NOT NULL UNIQUE REFERENCES submissions(id) ON DELETE CASCADE,
  status              TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
  model               TEXT NOT NULL,
  prompt_version      TEXT NOT NULL,
  ai_total            NUMERIC(4,2),            -- weighted 1-5; NULL if nothing scorable
  injection_suspected BOOLEAN NOT NULL DEFAULT false,
  error               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE criterion_scores (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id   UUID NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  weight          INT  NOT NULL CHECK (weight BETWEEN 1 AND 100),
  ai_score        INT  NOT NULL CHECK (ai_score BETWEEN 1 AND 5),
  evidence        JSONB NOT NULL DEFAULT '[]',
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('ok', 'needs_review')),
  review_note     TEXT,                        -- why it needs review
  override_score  INT CHECK (override_score BETWEEN 1 AND 5),
  override_reason TEXT,
  overridden_at   TIMESTAMPTZ,
  UNIQUE (evaluation_id, name),
  -- An override must always carry a reason.
  CHECK ((override_score IS NULL) = (override_reason IS NULL))
);
