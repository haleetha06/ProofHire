-- 003: evaluations become a small job queue, and expired sessions keep the candidate's work.
--
-- Before: the submit request waited for the LLM, and a retry DELETEd and re-inserted the evaluation, which could
-- race with a running evaluation and wipe a completed one (and the recruiter's overrides with it).
-- After: submit inserts a 'pending' row and returns at once. A worker claims it atomically
-- (pending -> running), and only the claimer may complete or fail it. Nothing is deleted.

ALTER TABLE evaluations DROP CONSTRAINT IF EXISTS evaluations_status_check;
ALTER TABLE evaluations
  ADD CONSTRAINT evaluations_status_check CHECK (status IN ('pending', 'running', 'completed', 'failed'));

ALTER TABLE evaluations
  ADD COLUMN attempts       INT NOT NULL DEFAULT 0,
  ADD COLUMN scored_weight  INT CHECK (scored_weight BETWEEN 0 AND 100),  -- % of rubric weight with a verified AI score
  ADD COLUMN started_at     TIMESTAMPTZ,
  ADD COLUMN completed_at   TIMESTAMPTZ;

-- Existing completed rows: they were scored under the old rules, so derive coverage from their criteria.
UPDATE evaluations e
   SET scored_weight = COALESCE((
         SELECT round(100.0 * sum(cs.weight) FILTER (WHERE cs.status = 'ok') / NULLIF(sum(cs.weight), 0))
           FROM criterion_scores cs WHERE cs.evaluation_id = e.id), 0),
       completed_at = e.created_at
 WHERE e.status = 'completed';
-- Old totals were averaged over verified criteria only; a partial total is not comparable, so clear it.
UPDATE evaluations SET ai_total = NULL WHERE status = 'completed' AND scored_weight < 100;

CREATE INDEX evaluations_queue_idx ON evaluations (status) WHERE status IN ('pending', 'running');

-- A submission created from the saved draft when time ran out (the candidate never clicked Submit).
ALTER TABLE submissions ADD COLUMN auto_submitted BOOLEAN NOT NULL DEFAULT false;

-- Fast lookup of a recruiter's candidate by email (invites reuse the existing candidate record).
CREATE INDEX candidates_recruiter_email_idx ON candidates (recruiter_id, lower(email));
