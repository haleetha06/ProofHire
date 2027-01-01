// Append-only audit trail (see migrations/006_audit_events.sql). Call recordEvent INSIDE the transaction that makes
// the change, so an action can never happen without its record (or be recorded without happening).
import { PoolClient } from 'pg';

export type AuditAction =
  | 'score_override' | 'decision' | 'invite_created' | 'invite_revoked' | 'invite_resent'
  | 'assessment_approved' | 'evaluation_retried' | 'names_revealed' | 'invite_restored';

export async function recordEvent(
  db: Pick<PoolClient, 'query'>,
  e: {
    jobId: string;
    actorId: string;
    action: AuditAction;
    inviteId?: string | null;
    subjectId?: string | null;
    subjectName?: string | null;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_events (job_id, invite_id, actor_id, action, subject_id, subject_name, before_value, after_value, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      e.jobId, e.inviteId ?? null, e.actorId, e.action, e.subjectId ?? null, e.subjectName ?? null,
      e.before === undefined ? null : JSON.stringify(e.before),
      e.after === undefined ? null : JSON.stringify(e.after),
      e.reason ?? null,
    ],
  );
}
