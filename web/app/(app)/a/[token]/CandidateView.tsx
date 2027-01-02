'use client';
// Candidate assessment page. The SERVER owns the deadline; the timer here is display-only.
import { useCallback, useEffect, useRef, useState, useLayoutEffect } from 'react';
import { useParams } from 'next/navigation';
import { api, ApiError, API_URL } from '@/lib/api';
import { createDraftSync, DraftSync } from '@/lib/draftSync';
import { timerAnnouncement } from '@/lib/timerAnnouncement';
import { clearsOnNextSave } from '@/lib/connectionError';
import { keepaliveAllowed } from '@/lib/keepalive';
import { isAlreadySubmitted, SUBMITTED_ELSEWHERE } from '@/lib/otherTab';
import { MAX_ANSWER_CHARS, shouldRetryAutoSubmit, SUBMIT_GRACE_MS, SUBMIT_RETRY_EVERY_MS } from '@/lib/submitRetry';

type View = {
  state: 'not_started' | 'in_progress' | 'submitted' | 'expired' | 'revoked' | 'link_expired';
  task: { title: string; time_limit_minutes: number; instructions: string | null };
  deadline: string | null;
  server_now: string;
  draft_text: string | null;
  submitted_at: string | null;
  auto_submitted: boolean;
};

const AUTOSAVE_MS = 30_000;

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

const isTyping = (el: Element | null) =>
  !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || (el as HTMLElement).isContentEditable);

export default function CandidatePage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<View | null>(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  // Autosave problems live apart from other errors, so a later successful save can clear them.
  const [saveError, setSaveError] = useState('');
  // True while `error` is only "could not reach the server": the next successful save proves that's over.
  const errorClearsOnSave = useRef(false);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [now, setNow] = useState(Date.now());
  const offset = useRef(0); // server clock minus browser clock
  // Tracks what the server has CONFIRMED; text only counts as saved after a 2xx (see lib/draftSync.ts).
  const draft = useRef<DraftSync | null>(null);
  const leaving = useRef(false); // set by pagehide (refresh, close, navigate away)
  // Two tabs: text from THIS tab that was never sent because the other tab submitted first (shown to copy).
  const [unsent, setUnsent] = useState<string | null>(null);
  const submittedHere = useRef(false);
  const onSaveRefused = useRef<() => void>(() => {});
  if (!draft.current) {
    draft.current = createDraftSync(async (text) => {
      const body = JSON.stringify({ text });
      const res = await fetch(`${API_URL}/public/a/${token}/draft`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        // keepalive lets the save finish while the page unloads (see lib/keepalive.ts for the 64 KB limit).
        keepalive: keepaliveAllowed(body, { hidden: document.visibilityState === 'hidden', leaving: leaving.current }),
      });
      if (res.status === 409) onSaveRefused.current(); // maybe submitted from another tab: check
      return res.ok;
    }, '', (result, text) => {
      // Every save path reports here (timer, tab switch, page close), so any success clears the banner.
      if (result === 'saved') {
        setSavedAt(new Date().toLocaleTimeString());
        setSaveError('');
        if (errorClearsOnSave.current) {
          errorClearsOnSave.current = false;
          setError('');
        }
      } else if (text.length > MAX_ANSWER_CHARS) {
        setSaveError(`Your answer is over ${MAX_ANSWER_CHARS.toLocaleString()} characters, so it can't be saved. Shorten it to keep saving.`);
      } else {
        setSaveError('Autosave failed. We will keep trying every 30 seconds; keep this tab open.');
      }
    });
  }
  const answerRef = useRef('');
  answerRef.current = answer;
  const autoSubmitted = useRef(false);
  // Keyboard and screen reader support: where focus goes next, and what the countdown announces.
  const instructionsRef = useRef<HTMLHeadingElement>(null);
  const thanksRef = useRef<HTMLParagraphElement>(null);
  const focusNext = useRef<'instructions' | 'thanks' | null>(null);
  const viewRef = useRef<View | null>(null);
  const prevRemaining = useRef<number | null>(null);
  const [timerNote, setTimerNote] = useState('');

  const applyView = useCallback((v: View) => {
    offset.current = new Date(v.server_now).getTime() - Date.now();
    viewRef.current = v;
    setView(v);
    if (v.draft_text !== null) {
      setAnswer((cur) => cur || v.draft_text || '');
      draft.current?.markSaved(v.draft_text);
    }
  }, []);

  useEffect(() => {
    api<View>(`/public/a/${token}`, { auth: false }).then(applyView).catch((e) => setError(e.message));
  }, [token, applyView]);

  // Display timer tick.
  useEffect(() => {
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      const v = viewRef.current;
      if (v?.state === 'in_progress' && v.deadline) {
        const left = new Date(v.deadline).getTime() - (at + offset.current);
        const note = timerAnnouncement(prevRemaining.current, left);
        prevRemaining.current = left;
        if (note) setTimerNote(note);
      }
    }, 1000);
    return () => clearInterval(t);
  }, []);

  // Autosave every 30 s while in progress (only if text changed).
  useEffect(() => {
    if (view?.state !== 'in_progress') return;
    const t = setInterval(async () => {
      const text = answerRef.current;
      if (text.length > MAX_ANSWER_CHARS) {
        setSaveError(`Your answer is over ${MAX_ANSWER_CHARS.toLocaleString()} characters, so it can't be saved. Shorten it to keep saving.`);
        return;
      }
      await draft.current!.save(text); // the banner is updated by the onResult callback above
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, [view?.state, token]);

  // Time's up: submit what's written, so a candidate never loses their work by not clicking in time.
  useEffect(() => {
    if (view?.state !== 'in_progress' || !view.deadline || autoSubmitted.current) return;
    const remainingMs = new Date(view.deadline).getTime() - (now + offset.current);
    if (remainingMs <= 0 && answerRef.current.trim()) {
      autoSubmitted.current = true;
      void autoSubmit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, view]);

  // After Start, focus goes to the instructions; after Submit, to the "Thank you" message. (It used to fall back to
  // the page, so keyboard and screen reader users lost their place.)
  // useLayoutEffect: focus moves before the new screen is painted, so nobody can start typing in the answer box
  // first and have focus pulled away mid-word. And if focus is already in a text field, it stays there.
  useLayoutEffect(() => {
    if (isTyping(document.activeElement)) return;
    if (focusNext.current === 'instructions' && view?.state === 'in_progress') {
      focusNext.current = null;
      instructionsRef.current?.focus();
    } else if (focusNext.current === 'thanks' && view?.state === 'submitted') {
      focusNext.current = null;
      thanksRef.current?.focus();
    }
  }, [view?.state]);

  // Save immediately when the tab is hidden or closed, so a crash or closed laptop loses nothing.
  // keepalive lets the request finish even while the page is unloading.
  useEffect(() => {
    if (view?.state !== 'in_progress') return;
    const flush = () => void draft.current!.save(answerRef.current);
    const onVisibility = () => document.visibilityState === 'hidden' && flush();
    // Safari fires pagehide on refresh while the page is still "visible"; mark it as leaving so the save uses keepalive.
    const onPageHide = () => {
      leaving.current = true;
      flush();
    };
    const onPageShow = () => { leaving.current = false; }; // back from the back/forward cache
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [view?.state, token]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      focusNext.current = 'instructions';
      applyView(await api<View>(`/public/a/${token}/start`, { method: 'POST', auth: false }));
    } catch (e) {
      errorClearsOnSave.current = clearsOnNextSave(e);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const refreshView = async () => {
    try { applyView(await api<View>(`/public/a/${token}`, { auth: false })); } catch { /* keep current view */ }
  };

  // An autosave was refused. If the session turns out to be submitted and not from here, another tab sent it.
  onSaveRefused.current = () => {
    void refreshView().then(() => {
      if (viewRef.current?.state === 'submitted' && !submittedHere.current) setUnsent(answerRef.current);
    });
  };

  async function submit() {
    if (!confirm('Submit your answer? You cannot change it afterwards.')) return;
    setBusy(true);
    setError('');
    try {
      await api(`/public/a/${token}/submit`, { method: 'POST', body: { answer: answerRef.current }, auth: false });
      submittedHere.current = true;
    } catch (e) {
      if (isAlreadySubmitted(e)) {
        setUnsent(answerRef.current);
      } else {
        errorClearsOnSave.current = clearsOnNextSave(e);
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
    focusNext.current = 'thanks';
    await refreshView();
  }

  // Time's up. If the submit fails (network blip, busy server), keep trying while the server's grace period lasts,
  // and save the draft each time so the server's own fallback has the latest text. (Before, one failed request
  // meant anything typed since the last 30-second autosave was lost.)
  async function autoSubmit() {
    setBusy(true);
    errorClearsOnSave.current = false; // time-up messages stay until the submit resolves
    setError('');
    const graceEnds = new Date(view!.deadline!).getTime() + SUBMIT_GRACE_MS;
    for (;;) {
      try {
        await api(`/public/a/${token}/submit`, { method: 'POST', body: { answer: answerRef.current }, auth: false });
        submittedHere.current = true;
        break;
      } catch (e) {
        if (isAlreadySubmitted(e)) {
          setUnsent(answerRef.current);
          break;
        }
        const status = e instanceof ApiError ? e.status : 0;
        void draft.current!.save(answerRef.current);
        if (!shouldRetryAutoSubmit(status, graceEnds - (Date.now() + offset.current))) {
          setError(`Time is up and we couldn't submit automatically (${(e as Error).message}). Your last saved draft will be submitted for you.`);
          break;
        }
        setError('Time is up. Submitting your answer… (the connection failed, trying again)');
        await new Promise((r) => setTimeout(r, SUBMIT_RETRY_EVERY_MS));
      }
    }
    setBusy(false);
    focusNext.current = 'thanks';
    await refreshView();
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
          <p className="muted">Your work is autosaved every 30 seconds and whenever you leave the page. If time runs out, your answer is submitted automatically. Only your written answer is evaluated; your name and email are never shown to the AI evaluator. A human recruiter makes every decision.</p>
          {/* Shown here too: a failed Start (no connection, server error) used to do nothing visible. */}
          {error && <p className="error" role="alert">{error}</p>}
          <button onClick={start} disabled={busy}>Start assessment</button>
        </div>
      )}

      {view.state === 'in_progress' && (
        <>
          <div className="card row">
            <div>
              <span className="muted">Time remaining</span>
              <div className="timer">{remaining > 0 ? fmt(remaining) : 'Time is up. Submit now.'}</div>
            </div>
            {/* Announced only at 5 minutes and 1 minute left; the visible timer is not read out every second. */}
            <p className="sr-only" aria-live="polite">{timerNote}</p>
            <div className="muted" style={{ textAlign: 'right' }}>{savedAt ? `Draft saved at ${savedAt}` : 'Autosaves every 30 s'}</div>
          </div>
          <div className="card">
            <h2 ref={instructionsRef} tabIndex={-1} style={{ marginTop: 0 }}>Instructions</h2>
            <p style={{ whiteSpace: 'pre-wrap' }}>{view.task.instructions}</p>
          </div>
          <label htmlFor="answer">Your answer</label>
          <textarea id="answer" dir="auto" style={{ minHeight: 320 }} value={answer} onChange={(e) => setAnswer(e.target.value)}
            aria-describedby="answer-length" />
          <p id="answer-length" className={answer.length > MAX_ANSWER_CHARS ? 'error' : 'muted'}
            style={{ textAlign: 'right', marginTop: 4 }} aria-live="polite">
            {answer.length > MAX_ANSWER_CHARS * 0.9
              ? `${answer.length.toLocaleString()} / ${MAX_ANSWER_CHARS.toLocaleString()} characters${answer.length > MAX_ANSWER_CHARS ? ': too long to save or submit' : ''}`
              : ''}
          </p>
          {saveError && <p className="error" role="alert">{saveError}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button onClick={() => submit()} disabled={busy || !answer.trim() || answer.length > MAX_ANSWER_CHARS}>Submit answer</button>
          <p className="muted">When the timer reaches zero, your answer is submitted automatically.</p>
        </>
      )}

      {view.state === 'submitted' && (
        <div className="card">
          <p ref={thanksRef} tabIndex={-1}>Thank you. Your answer was submitted at {new Date(view.submitted_at!).toLocaleString()}.</p>
          {view.auto_submitted && (
            <p className="muted">Time ran out before you clicked Submit, so your last autosaved draft was submitted for you.</p>
          )}
          {unsent !== null && (
            <>
              <p className="notice" role="alert">{SUBMITTED_ELSEWHERE}</p>
              {unsent.trim() && (
                <>
                  <label htmlFor="unsent">Text from this tab (not sent)</label>
                  <textarea id="unsent" readOnly dir="auto" value={unsent} onFocus={(e) => e.target.select()} style={{ minHeight: 160 }} />
                </>
              )}
            </>
          )}
        </div>
      )}

      {view.state === 'expired' && (
        <div className="card"><p>The time limit for this assessment has passed and no answer was saved, so there is nothing to submit.</p></div>
      )}
      {view.state === 'revoked' && (
        <div className="card"><p>This invite was withdrawn by the recruiter, so this link no longer works. If you think this is a mistake, contact them directly.</p></div>
      )}
      {view.state === 'link_expired' && (
        <div className="card"><p>This invite link has expired because it wasn&apos;t opened in time. Ask the recruiter to send you a new one.</p></div>
      )}
    </div>
  );
}
