'use client';
// Candidate assessment page. The SERVER owns the deadline; the timer here is display-only.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';

type View = {
  state: 'not_started' | 'in_progress' | 'submitted' | 'expired';
  task: { title: string; time_limit_minutes: number; instructions: string | null };
  deadline: string | null;
  server_now: string;
  draft_text: string | null;
  submitted_at: string | null;
};

const AUTOSAVE_MS = 30_000;

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export default function CandidatePage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<View | null>(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [now, setNow] = useState(Date.now());
  const offset = useRef(0); // server clock minus browser clock
  const lastSaved = useRef('');
  const answerRef = useRef('');
  answerRef.current = answer;

  const applyView = useCallback((v: View) => {
    offset.current = new Date(v.server_now).getTime() - Date.now();
    setView(v);
    if (v.draft_text !== null) {
      setAnswer((cur) => cur || v.draft_text || '');
      lastSaved.current = v.draft_text;
    }
  }, []);

  useEffect(() => {
    api<View>(`/public/a/${token}`, { auth: false }).then(applyView).catch((e) => setError(e.message));
  }, [token, applyView]);

  // Display timer tick.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Autosave every 30 s while in progress (only if text changed).
  useEffect(() => {
    if (view?.state !== 'in_progress') return;
    const t = setInterval(async () => {
      const text = answerRef.current;
      if (text === lastSaved.current) return;
      try {
        await api(`/public/a/${token}/draft`, { method: 'PUT', body: { text }, auth: false });
        lastSaved.current = text;
        setSavedAt(new Date().toLocaleTimeString());
      } catch (e) {
        setError(`Autosave failed: ${(e as Error).message}`);
      }
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, [view?.state, token]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      applyView(await api<View>(`/public/a/${token}/start`, { method: 'POST', auth: false }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!confirm('Submit your answer? You cannot change it afterwards.')) return;
    setBusy(true);
    setError('');
    try {
      await api(`/public/a/${token}/submit`, { method: 'POST', body: { answer }, auth: false });
      setView(await api<View>(`/public/a/${token}`, { auth: false }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !view) return <p className="error" role="alert">{error === 'Not found' ? 'This assessment link is invalid.' : error}</p>;
  if (!view) return <p className="muted">Loading…</p>;

  const remaining = view.deadline ? new Date(view.deadline).getTime() - (now + offset.current) : 0;

  return (
    <div>
      <h1>{view.task.title}</h1>

      {view.state === 'not_started' && (
        <div className="card">
          <p>You will have <strong>{view.task.time_limit_minutes} minutes</strong> once you start. The instructions appear when the timer starts.</p>
          <p className="muted">Your work is autosaved every 30 seconds. Only your written answer is evaluated; your name and email are never shown to the AI evaluator. A human recruiter makes every decision.</p>
          <button onClick={start} disabled={busy}>Start assessment</button>
        </div>
      )}

      {view.state === 'in_progress' && (
        <>
          <div className="card row">
            <div>
              <span className="muted">Time remaining (display only; the server enforces the deadline)</span>
              <div className="timer" aria-live="polite">{remaining > 0 ? fmt(remaining) : 'Time is up. Submit now.'}</div>
            </div>
            <div className="muted" style={{ textAlign: 'right' }}>{savedAt ? `Draft saved at ${savedAt}` : 'Autosaves every 30 s'}</div>
          </div>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>Instructions</h2>
            <p style={{ whiteSpace: 'pre-wrap' }}>{view.task.instructions}</p>
          </div>
          <label htmlFor="answer">Your answer</label>
          <textarea id="answer" style={{ minHeight: 320 }} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          {error && <p className="error" role="alert">{error}</p>}
          <button onClick={submit} disabled={busy || !answer.trim()}>Submit answer</button>
        </>
      )}

      {view.state === 'submitted' && (
        <div className="card"><p>Thank you. Your answer was submitted at {new Date(view.submitted_at!).toLocaleString()}.</p></div>
      )}

      {view.state === 'expired' && (
        <div className="card"><p>The time limit for this assessment has passed, so it can no longer be submitted.</p></div>
      )}
    </div>
  );
}
