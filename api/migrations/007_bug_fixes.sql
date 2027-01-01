-- Bug-fix round (2027-01):
--  1. Evaluation leases: a worker holds a 'running' row only while it keeps renewing lease_until. A crashed or
--     redeployed server stops renewing, so its rows count against the concurrency cap for at most one lease
--     (about 2 minutes) instead of 15, and the sweep re-queues them as soon as the lease runs out.
--  2. served_model: the model that actually answered (the API may fall back to another model). `model` stays the
--     one we asked for.
--  3. decision_reason: a reject (and any decision on a flagged or unreviewed candidate) must say why.
--  4. session_version: logging out bumps it, which invalidates every token issued before.
--  5. Audit: revealing names during blind review is recorded, like every other human action.

ALTER TABLE evaluations ADD COLUMN lease_until TIMESTAMPTZ;
ALTER TABLE evaluations ADD COLUMN served_model TEXT;

ALTER TABLE invites ADD COLUMN decision_reason TEXT;

ALTER TABLE recruiters ADD COLUMN session_version INT NOT NULL DEFAULT 0;

ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
  'score_override', 'decision', 'invite_created', 'invite_revoked', 'invite_resent',
  'assessment_approved', 'evaluation_retried', 'names_revealed'));
