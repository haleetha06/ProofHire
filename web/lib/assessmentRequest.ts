// The request behind the two AI generate buttons (components/AssessmentEditor.tsx). The API refuses to replace a
// saved draft unless asked with { replace: true }, so only Regenerate may send it: the first "Generate with AI"
// must not, or a page that failed to load the draft could still wipe it.
export type GenerateMode = 'first' | 'regenerate';

export function generateRequest(mode: GenerateMode): { method: 'POST'; body?: { replace: true } } {
  return mode === 'regenerate' ? { method: 'POST', body: { replace: true } } : { method: 'POST' };
}

type Editable = { status: string; skills: string[]; task: unknown; rubric: unknown };

/** True when the editor holds changes that aren't saved yet (only drafts can be edited). */
export function isDraftDirty(saved: Editable | null, draft: Editable | null, skillsText: string): boolean {
  if (!saved || !draft || saved.status !== 'draft') return false;
  const norm = (t: string) => t.split(',').map((s) => s.trim()).filter(Boolean).join(',');
  return norm(skillsText) !== norm(saved.skills.join(','))
    || JSON.stringify(draft.task) !== JSON.stringify(saved.task)
    || JSON.stringify(draft.rubric) !== JSON.stringify(saved.rubric);
}
