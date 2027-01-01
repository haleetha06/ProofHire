-- A recruiter can undo a revoke (POST /invites/:id/restore). The candidate gets their original link back with the
-- original deadline, and the restore is recorded like every other human action.
ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
  'score_override', 'decision', 'invite_created', 'invite_revoked', 'invite_resent',
  'assessment_approved', 'evaluation_retried', 'names_revealed', 'invite_restored'));
