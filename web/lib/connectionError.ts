// An error that only means "no answer from the server" (lib/api.ts uses status 0 for that) is out of date as soon
// as a later request gets through, so the candidate page clears it after the next successful autosave.
export function clearsOnNextSave(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { status?: unknown }).status === 0;
}
