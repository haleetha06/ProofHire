'use client';
// Results: AI-proposed ranking (decision support), evidence per criterion, overrides, and the human decision.
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import Header from '@/components/Header';
import { api } from '@/lib/api';
import AuditHistory from '@/components/AuditHistory';
import JobNotFound from '@/components/JobNotFound';
import { decisionNote } from '@/lib/resultsText';

type CriterionRow = {
  id: string;
  name: string;
  weight: number;
  ai_score: number | null;
  evidence: string[];
  reason: string;
  status: 'ok' | 'needs_review';
  review_note: string | null;
  override_score: number | null;
  override_reason: string | null;
  effective_score: number | null;
};

type Result = {
  invite_id: string;
  /** Blind-review pseudonym. Names come only from POST /jobs/:id/reveal-names (audited). */
  alias: string;
  submission: { id: string; answer_text: string; submitted_at: string; auto_submitted: boolean };
  evaluation: null | {
    status: 'pending' | 'running' | 'completed' | 'failed';
    model: string;
    requested_model: string;
    prompt_version: string;
    ai_total: number | null;
    adjusted_total: number | null;
    coverage: number;
    injection_suspected: boolean;
    needs_review_count: number;
    error: string | null;
  };
  criteria: CriterionRow[];
  ranking_status: 'ranked' | 'needs_review' | 'evaluating' | 'failed';
  rank: number | null;
  tied: boolean;
  final_status: 'advance' | 'hold' | 'reject' | null;
  decision_reason: string | null;
};

type Names = Record<string, { name: string; email: string }>;

const GROUPS: { key: Result['ranking_status']; title: string; hint: string }[] = [
  { key: 'ranked', title: 'Ranked', hint: 'Every criterion has a verified AI score or your override, so these totals are comparable.' },
  { key: 'needs_review', title: 'Needs your review before ranking',
    hint: 'Some criteria could not be verified (or the answer looked like it addressed the AI grader). These are not ranked lower: they are waiting for you. Override the flagged criteria to rank them.' },
  { key: 'evaluating', title: 'AI evaluation in progress', hint: 'This page refreshes automatically.' },
  { key: 'failed', title: 'AI evaluation failed', hint: 'The answer is safe. Retry the evaluation, or score it yourself.' },
];

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2));

function OverrideForm({ c, onDone }: { c: CriterionRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [score, setScore] = useState(c.override_score ?? c.ai_score ?? 3);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api(`/criterion-scores/${c.id}/override`, { method: 'PATCH', body: { score, reason } });
      setOpen(false);
      setReason('');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function undo(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api(`/criterion-scores/${c.id}/override`, { method: 'DELETE', body: { reason } });
      setUndoing(false);
      setReason('');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (undoing) {
    return (
      <form onSubmit={undo}>
        <label htmlFor={`u${c.id}`}>Why undo this override? (required)</label>
        <textarea id={`u${c.id}`} required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 60 }} />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit">Undo override</button>
        <button type="button" className="secondary" onClick={() => setUndoing(false)}>Cancel</button>
      </form>
    );
  }
  if (!open) {
    return (
      <>
        <button className="secondary" onClick={() => setOpen(true)}>Override</button>
        {c.override_score !== null && <button className="secondary" onClick={() => setUndoing(true)}>Undo</button>}
      </>
    );
  }
  return (
    <form onSubmit={save}>
      <label htmlFor={`s${c.id}`}>New score</label>
      <select id={`s${c.id}`} value={score} onChange={(e) => setScore(Number(e.target.value))}>
        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      <label htmlFor={`r${c.id}`}>Reason (required)</label>
      <textarea id={`r${c.id}`} required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 60 }} />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit">Save override</button>
      <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

function ResultCard({ r, label, reload, jobId }: { r: Result; label: string; reload: () => void; jobId: string }) {
  // Bumped after every action so an open History panel reloads.
  const [historyKey, setHistoryKey] = useState(0);
  const refresh = () => {
    reload();
    setHistoryKey((k) => k + 1);
  };
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const ev = r.evaluation;

  // Reject opens a reason box first: a person is being turned away, so the "why" has to be written down.
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  async function decide(status: 'advance' | 'hold' | 'reject', reason?: string) {
    setError('');
    try {
      await api(`/invites/${r.invite_id}/decision`, { method: 'PATCH', body: reason ? { status, reason } : { status } });
      setRejecting(false);
      setRejectReason('');
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function retry() {
    setError('');
    try {
      await api(`/submissions/${r.submission.id}/evaluate`, { method: 'POST' });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="card">
      <div className="row">
        <div style={{ flex: 2 }}>
          <strong>{r.rank ? `${r.tied ? '=' : '#'}${r.rank} · ` : ''}{label}</strong>
          {r.tied && <span className="badge" title="Same total as another candidate. The order inside a tie is by submission time only.">tied</span>}
          <div className="muted">
            Submitted {new Date(r.submission.submitted_at).toLocaleString()}
            {r.submission.auto_submitted && ' · auto-submitted when time ran out'}
          </div>
        </div>
        <div>
          <div className="muted">AI-proposed</div>
          <strong>{fmt(ev?.ai_total)}</strong> <span className="muted">/ 5</span>
        </div>
        <div>
          <div className="muted">After overrides</div>
          <strong>{fmt(ev?.adjusted_total)}</strong> <span className="muted">/ 5</span>
          {ev && ev.status === 'completed' && ev.coverage < 100 && (
            <div className="muted">{ev.coverage}% of rubric scored</div>
          )}
        </div>
        <div>
          {ev?.status === 'failed' && <span className="badge bad">evaluation failed</span>}
          {(ev?.status === 'pending' || ev?.status === 'running') && <span className="badge">AI {ev.status === 'pending' ? 'queued' : 'grading…'}</span>}
          {ev?.injection_suspected && <span className="badge bad">possible prompt injection</span>}{' '}
          {!!ev?.needs_review_count && <span className="badge warn">{ev.needs_review_count} need review</span>}{' '}
          {r.final_status
            ? <span className={`badge ${r.final_status === 'advance' ? 'ok' : r.final_status === 'reject' ? 'bad' : 'warn'}`}>{r.final_status}</span>
            : <span className="badge">no decision</span>}
        </div>
      </div>

      <button className="secondary" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide details' : 'Review'}</button>

      {open && (
        <div>
          {ev?.status === 'failed' && (
            <p className="error">AI evaluation failed: {ev.error} <button onClick={retry}>Retry evaluation</button></p>
          )}
          {ev?.injection_suspected && (
            <p className="notice">This answer may contain text aimed at the AI grader. All criteria are held for your review and no AI total is proposed. This is often a false alarm, and it never counts against the candidate: read the answer and score it yourself.</p>
          )}

          <h3>Answer</h3>
          <pre className="answer" dir="auto">{r.submission.answer_text}</pre>

          {r.criteria.length > 0 && (
            <>
              <h3>Criteria</h3>
              <div className="overflow">
                <table>
                  <thead>
                    <tr><th>Criterion</th><th>AI score</th><th>Evidence &amp; reasoning</th><th>Recruiter</th></tr>
                  </thead>
                  <tbody>
                    {r.criteria.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.name}</strong>
                          <div className="muted">weight {c.weight}</div>
                          {c.status === 'needs_review' && <span className="badge warn">needs review</span>}
                        </td>
                        <td>{c.ai_score ?? '—'}</td>
                        <td>
                          {c.evidence.map((q, i) => <blockquote key={i} dir="auto">{q}</blockquote>)}
                          <div>{c.reason}</div>
                          {c.review_note && <div className="muted">⚠ {c.review_note}</div>}
                        </td>
                        <td>
                          {c.override_score !== null && (
                            <div>
                              <strong>Override: {c.override_score}</strong>
                              <div className="muted">{c.override_reason}</div>
                            </div>
                          )}
                          <OverrideForm c={c} onDone={refresh} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {ev && (
            <p className="muted">
              Evaluated by {ev.model}
              {ev.requested_model && ev.requested_model !== ev.model && ` (requested ${ev.requested_model}; the provider used a fallback)`}
              {' '}· prompt {ev.prompt_version}
            </p>
          )}

          <h3>Final decision (recruiter only)</h3>
          {r.decision_reason && <p className="muted">Reason on record: {r.decision_reason}</p>}
          {rejecting ? (
            <form onSubmit={(e) => { e.preventDefault(); void decide('reject', rejectReason); }}>
              <label htmlFor={`rj${r.invite_id}`}>Why are you rejecting {label}? (required, kept in the audit log)</label>
              <textarea id={`rj${r.invite_id}`} required minLength={5} value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)} style={{ minHeight: 60 }} />
              <button type="submit" className="danger">Confirm reject</button>
              <button type="button" className="secondary" onClick={() => setRejecting(false)}>Cancel</button>
            </form>
          ) : (
            <>
              <button onClick={() => decide('advance')}>Advance</button>
              <button className="secondary" onClick={() => decide('hold')}>Hold</button>
              <button className="danger" onClick={() => setRejecting(true)}>Reject…</button>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <AuditHistory key={historyKey} jobId={jobId} inviteId={r.invite_id} />
        </div>
      )}
    </div>
  );
}

export default function ResultsPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ label: string; results: Result[] } | null>(null);
  // Names are fetched only when the recruiter asks (the API records that in the audit log).
  const [names, setNames] = useState<Names | null>(null);
  const [showNames, setShowNames] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api<{ label: string; results: Result[] }>(`/jobs/${id}/results`).then(setData).catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function toggleNames(on: boolean) {
    setError('');
    if (on && !names) {
      try {
        setNames(await api<Names>(`/jobs/${id}/reveal-names`, { method: 'POST' }));
      } catch (e) {
        setError((e as Error).message);
        return;
      }
    }
    setShowNames(on);
  }

  // While any AI evaluation is queued or running, refresh every 4 s.
  const evaluating = !!data?.results.some((r) => r.ranking_status === 'evaluating');
  useEffect(() => {
    if (!evaluating) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [evaluating, load]);

  if (error === 'Not found') return (<><Header /><JobNotFound /></>);

  return (
    <>
      <Header />
      <p><Link href={`/jobs/${id}`}>← Back to job</Link></p>
      <h1>Results</h1>
      <p className="notice"><strong>Decision support only.</strong> {decisionNote(data?.label)} Only candidates whose every criterion has a verified score (or your override) are ranked, so totals are always comparable.</p>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={showNames} onChange={(e) => void toggleNames(e.target.checked)} />
        Show candidate names (hidden by default to reduce bias; showing them is recorded in the history)
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {data && data.results.length === 0 && <p className="muted">No submissions yet.</p>}
      {data && GROUPS.map((g) => {
        const rows = data.results.filter((r) => r.ranking_status === g.key);
        if (!rows.length) return null;
        return (
          <section key={g.key}>
            <h2>{g.title} <span className="badge">{rows.length}</span></h2>
            <p className="muted">{g.hint}</p>
            {rows.map((r) => (
              <ResultCard
                key={r.invite_id}
                r={r}
                label={showNames && names?.[r.invite_id] ? `${names[r.invite_id].name} (${names[r.invite_id].email})` : r.alias}
                reload={load}
                jobId={id}
              />
            ))}
          </section>
        );
      })}
    </>
  );
}
