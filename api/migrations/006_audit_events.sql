-- Append-only audit trail of every human action that affects a candidate: score overrides (with the value before
-- and after, and the reason), decisions, invite changes, assessment approval and evaluation retries.
-- Overrides used to keep only the LATEST value; earlier changes were lost.
CREATE TABLE audit_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id       UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  invite_id    UUID REFERENCES invites(id) ON DELETE CASCADE,
  actor_id     UUID REFERENCES recruiters(id) ON DELETE SET NULL,
  action       TEXT NOT NULL CHECK (action IN (
                 'score_override', 'decision', 'invite_created', 'invite_revoked', 'invite_resent',
                 'assessment_approved', 'evaluation_retried')),
  subject_id   UUID,           -- e.g. the criterion_scores row for an override
  subject_name TEXT,           -- e.g. the criterion name, kept even if the subject is later removed
  before_value JSONB,
  after_value  JSONB,
  reason       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_job_idx ON audit_events (job_id, created_at);
CREATE INDEX audit_events_invite_idx ON audit_events (invite_id, created_at);

-- Append-only, enforced by the database: rows can't be edited, and can't be deleted directly. A delete that comes
-- from a cascade (the whole job or invite being deleted) runs inside the FK trigger, so trigger depth is > 0.
-- (actor_id's ON DELETE SET NULL is the one allowed update, also from a cascade.)
CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only (% refused)', TG_OP;
END $$;

CREATE TRIGGER audit_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
