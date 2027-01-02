'use client';
// Shows the AI-generated assessment. Drafts are editable; approved assessments are read-only.
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { generateRequest, isDraftDirty, type GenerateMode } from '@/lib/assessmentRequest';
import { installLeaveGuard } from '@/lib/leaveGuard';
import { addCriterion, balanceWeights, LEVELS, MAX_CRITERIA, MIN_CRITERIA, removeCriterion, type Criterion } from '@/lib/rubric';

export type { Criterion };
export type Assessment = {
  id: string;
  status: 'draft' | 'approved';
  skills: string[];
  task: { title: string; instructions: string; time_limit_minutes: number };
  rubric: Criterion[];
  model: string;
  prompt_version: string;
};


export default function AssessmentEditor({ jobId, onChange }: { jobId: string; onChange?: (a: Assessment | null) => void }) {
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [draft, setDraft] = useState<Assessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  // The skills box keeps the raw text the recruiter is typing. (Splitting and trimming on every keystroke made
  // it impossible to type a comma or a space, so you couldn't add a skill or write a two-word one.)
  const [skillsText, setSkillsText] = useState('');

  // Unsaved edits: ask before leaving by an in-app link, Back, refresh or closing the tab (lib/leaveGuard.ts).
  const dirty = isDraftDirty(assessment, draft, skillsText);
  const dirtyRef = useRef(false);
  const guardRef = useRef<ReturnType<typeof installLeaveGuard> | null>(null);
  useEffect(() => {
    const guard = installLeaveGuard(window, { isDirty: () => dirtyRef.current, ask: (m) => window.confirm(m) });
    guardRef.current = guard;
    return () => guard.dispose();
  }, []);
  useEffect(() => {
    dirtyRef.current = dirty;
    guardRef.current?.update();
  }, [dirty]);

  function apply(a: Assessment | null) {
    setAssessment(a);
    setDraft(a ? structuredClone(a) : null);
    setSkillsText(a ? a.skills.join(', ') : '');
    onChange?.(a);
  }

  // Only a 404 means "no assessment yet". Any other failure is shown as a load error with a retry, never as the
  // empty state: that state offers Generate, which used to replace the saved draft after a brief outage.
  const [loadError, setLoadError] = useState('');
  function fetchAssessment() {
    api<Assessment>(`/jobs/${jobId}/assessment`)
      .then(apply)
      .catch((e) => (e instanceof ApiError && e.status === 404 ? apply(null) : setLoadError((e as Error).message)))
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    fetchAssessment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);
  function retryLoad() {
    setLoading(true);
    setLoadError('');
    fetchAssessment();
  }

  async function run(label: string, fn: () => Promise<Assessment>) {
    setBusy(label);
    setError('');
    setSaved('');
    try {
      apply(await fn());
      if (label === 'save') setSaved('Saved.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  const parseSkills = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean);
  const body = () => ({ skills: parseSkills(skillsText), task: draft!.task, rubric: draft!.rubric });

  // Only Regenerate may replace a saved draft (see lib/assessmentRequest.ts).
  const generate = (mode: GenerateMode) =>
    run('generate', () => api(`/jobs/${jobId}/assessment/generate`, generateRequest(mode)));
  const save = () =>
    run('save', () =>
      api(`/jobs/${jobId}/assessment`, { method: 'PUT', body: body() }),
    );
  const approve = () => {
    if (!confirm('Approve this assessment? It becomes read-only and candidates can be invited.')) return;
    run('approve', async () => {
      await api(`/jobs/${jobId}/assessment`, { method: 'PUT', body: body() });
      return api(`/jobs/${jobId}/assessment/approve`, { method: 'POST' });
    });
  };

  if (loading) return <p className="muted">Loading assessment…</p>;

  if (loadError) {
    return (
      <div className="card">
        <p className="error" role="alert">Couldn&apos;t load this job&apos;s assessment: {loadError}</p>
        <button onClick={retryLoad}>Try again</button>
      </div>
    );
  }

  if (!assessment || !draft) {
    return (
      <div className="card">
        <p>No assessment yet. Generate a draft task and rubric from the job description, then review and edit it.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button onClick={() => generate('first')} disabled={!!busy}>{busy ? 'Generating…' : 'Generate with AI'}</button>
      </div>
    );
  }

  const readOnly = assessment.status === 'approved';
  const weightTotal = draft.rubric.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  const setTask = (patch: Partial<Assessment['task']>) => setDraft({ ...draft, task: { ...draft.task, ...patch } });
  const setCriterion = (i: number, patch: Partial<Criterion>) =>
    setDraft({ ...draft, rubric: draft.rubric.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const setRubric = (rubric: Criterion[]) => setDraft({ ...draft, rubric });

  return (
    <div className="card">
      <div className="row">
        <div>
          <span className={`badge ${readOnly ? 'ok' : 'warn'}`}>{assessment.status}</span>{' '}
          <span className="muted">Generated by {assessment.model} · prompt {assessment.prompt_version}</span>
        </div>
      </div>
      {readOnly && <p className="notice">Approved assessments are read-only.</p>}

      <label htmlFor="skills">Skills (comma separated)</label>
      <input
        id="skills"
        disabled={readOnly}
        value={skillsText}
        onChange={(e) => setSkillsText(e.target.value)}
      />

      <label htmlFor="ttitle">Task title</label>
      <input id="ttitle" disabled={readOnly} value={draft.task.title} onChange={(e) => setTask({ title: e.target.value })} />

      <label htmlFor="instr">Instructions</label>
      <textarea
        id="instr"
        style={{ minHeight: 140 }}
        disabled={readOnly}
        value={draft.task.instructions}
        onChange={(e) => setTask({ instructions: e.target.value })}
      />

      <label htmlFor="tl">Time limit (minutes)</label>
      <input
        id="tl"
        type="number"
        min={5}
        max={480}
        disabled={readOnly}
        value={draft.task.time_limit_minutes}
        onChange={(e) => setTask({ time_limit_minutes: Number(e.target.value) })}
      />

      <h3>
        Rubric{' '}
        <span className={`badge ${weightTotal === 100 ? 'ok' : 'bad'}`}>weights total {weightTotal}/100</span>
      </h3>
      {!readOnly && (
        <p className="muted">
          {MIN_CRITERIA}–{MAX_CRITERIA} criteria. Weights must add up to 100.{' '}
          {weightTotal !== 100 && (
            <button type="button" className="secondary" onClick={() => setRubric(draft.rubric.map((c, i) => ({ ...c, weight: balanceWeights(draft.rubric.map((x) => x.weight))[i] })))}>
              Balance weights to 100
            </button>
          )}
        </p>
      )}
      {draft.rubric.map((c, i) => (
        <div key={i} className="card">
          <div className="row">
            <div style={{ flex: 3 }}>
              <label htmlFor={`cn${i}`}>Criterion</label>
              <input id={`cn${i}`} disabled={readOnly} value={c.name} onChange={(e) => setCriterion(i, { name: e.target.value })} />
            </div>
            {!readOnly && (
              <div style={{ flex: 0, alignSelf: 'flex-end' }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={draft.rubric.length <= MIN_CRITERIA}
                  title={draft.rubric.length <= MIN_CRITERIA ? `A rubric needs at least ${MIN_CRITERIA} criteria` : 'Remove this criterion'}
                  aria-label={`Remove criterion ${c.name || i + 1}`}
                  onClick={() => setRubric(removeCriterion(draft.rubric, i))}
                >
                  Remove
                </button>
              </div>
            )}
            <div>
              <label htmlFor={`cw${i}`}>Weight</label>
              <input
                id={`cw${i}`}
                type="number"
                min={1}
                max={100}
                disabled={readOnly}
                value={c.weight}
                onChange={(e) => setCriterion(i, { weight: Number(e.target.value) })}
              />
            </div>
          </div>
          {LEVELS.map((lvl) => (
            <div key={lvl}>
              <label htmlFor={`a${i}${lvl}`}>Score {lvl} looks like</label>
              <input
                id={`a${i}${lvl}`}
                disabled={readOnly}
                value={c.anchors[lvl]}
                onChange={(e) => setCriterion(i, { anchors: { ...c.anchors, [lvl]: e.target.value } })}
              />
            </div>
          ))}
        </div>
      ))}

      {!readOnly && draft.rubric.length < MAX_CRITERIA && (
        <button type="button" className="secondary" onClick={() => setRubric(addCriterion(draft.rubric))}>
          + Add criterion
        </button>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="notice">{saved}</p>}
      {!readOnly && (
        <>
          <button onClick={save} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save changes'}</button>
          <button onClick={approve} disabled={!!busy || weightTotal !== 100}>Approve (locks it)</button>
          <button className="secondary" onClick={() => {
            if (confirm('Replace this draft with a new AI draft? Your edits will be lost.')) generate('regenerate');
          }} disabled={!!busy}>
            {busy === 'generate' ? 'Regenerating…' : 'Regenerate (discards edits)'}
          </button>
        </>
      )}
    </div>
  );
}
