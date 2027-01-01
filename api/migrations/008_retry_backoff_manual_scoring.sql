-- Review round 2 (2027-01):
--  1. next_attempt_at: after a "try again later" provider error the evaluation waits here before it can be claimed
--     again, with exponential backoff per answer. Before, every sweep and every finished job pulled it straight back,
--     so during a backlog one answer could use up all its retries within about a minute.
--  2. A failed evaluation gets one criterion row per rubric criterion (no AI score, marked for review), so the
--     recruiter can score it by hand, as the results page offers. Existing failed evaluations are backfilled here.

ALTER TABLE evaluations ADD COLUMN next_attempt_at TIMESTAMPTZ;

DROP INDEX IF EXISTS evaluations_queue_idx;
CREATE INDEX evaluations_queue_idx ON evaluations (status, next_attempt_at) WHERE status IN ('pending', 'running');

INSERT INTO criterion_scores (evaluation_id, name, weight, ai_score, evidence, reason, status, review_note)
SELECT e.id, c->>'name', (c->>'weight')::int, NULL, '[]'::jsonb, '', 'needs_review',
       'AI grading failed. Score this criterion yourself, or retry the AI evaluation.'
  FROM evaluations e
  JOIN submissions s ON s.id = e.submission_id
  JOIN invites i ON i.id = s.invite_id
  JOIN assessments a ON a.id = i.assessment_id
 CROSS JOIN LATERAL jsonb_array_elements(a.rubric) AS c
 WHERE e.status = 'failed'
ON CONFLICT (evaluation_id, name) DO NOTHING;
