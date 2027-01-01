// The request behind the two AI generate buttons (components/AssessmentEditor.tsx). The API refuses to replace a
// saved draft unless asked with { replace: true }, so only Regenerate may send it: the first "Generate with AI"
// must not, or a page that failed to load the draft could still wipe it.
export type GenerateMode = 'first' | 'regenerate';

export function generateRequest(mode: GenerateMode): { method: 'POST'; body?: { replace: true } } {
  return mode === 'regenerate' ? { method: 'POST', body: { replace: true } } : { method: 'POST' };
}
