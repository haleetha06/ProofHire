'use client';
// The append-only history of human actions for one candidate (overrides with reasons, decisions, invite changes).
import { useState } from 'react';
import { api } from '@/lib/api';

export type AuditEvent = {
  id: string;
  action: 'score_override' | 'decision' | 'invite_created' | 'invite_revoked' | 'invite_resent' | 'assessment_approved' | 'evaluation_retried' | 'names_revealed' | 'invite_restored';
  subject_name: string | null;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
  actor_email: string | null;
};

export function describe(e: AuditEvent): string {
  const b = e.before_value ?? {};
  const a = e.after_value ?? {};
  switch (e.action) {
    case 'score_override': {
      const from = b.override_score ?? b.ai_score;
      const fromLabel = b.override_score == null ? `AI score ${from ?? 'none'}` : `override ${from}`;
      if (a.override_score == null) return `${e.subject_name}: override ${from} undone (back to AI score ${b.ai_score ?? 'none'})`;
      return `${e.subject_name}: ${fromLabel} → ${a.override_score}`;
    }
    case 'decision':
      return b.status ? `Decision changed: ${b.status} → ${a.status}` : `Decision: ${a.status}`;
    case 'invite_created': return 'Invited';
    case 'invite_revoked': return 'Invite revoked';
    case 'invite_restored': return 'Revoke undone (original link and deadline restored)';
    case 'invite_resent': return 'New link sent (old link disabled)';
    case 'evaluation_retried': return 'AI evaluation retried';
    case 'assessment_approved': return 'Assessment approved';
    case 'names_revealed': return 'Candidate names shown during review';
  }
}

export default function AuditHistory({ jobId, inviteId }: { jobId: string; inviteId: string }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState('');

  function load() {
    api<AuditEvent[]>(`/jobs/${jobId}/audit?invite_id=${inviteId}`).then(setEvents).catch((e) => setError(e.message));
  }

  return (
    <details onToggle={(e) => (e.currentTarget.open && events === null ? load() : undefined)}>
      <summary>History (append-only record of every human action)</summary>
      {error && <p className="error">{error}</p>}
      {events?.length === 0 && <p className="muted">No actions yet.</p>}
      {events && events.length > 0 && (
        <ol style={{ paddingLeft: 18 }}>
          {events.map((e) => (
            <li key={e.id}>
              {describe(e)}
              {e.reason && <> · <em>&ldquo;{e.reason}&rdquo;</em></>}
              <div className="muted" style={{ fontSize: 12 }}>
                {new Date(e.created_at).toLocaleString()} · {e.actor_email ?? 'deleted user'}
              </div>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
