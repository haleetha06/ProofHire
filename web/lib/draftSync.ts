// Tracks which draft text the SERVER has confirmed, so a candidate's last edits are never silently dropped.
//
// The bug this replaces: the tab-close save marked text as "saved" before the request finished. If the server
// answered 429/409/500, autosave then believed the text was already saved and never re-sent it.
// Rule here: text only counts as saved after a 2xx response, and two identical saves are never in flight at once
// (visibilitychange and pagehide often fire back to back).

/** Sends the draft. Resolves true only when the server accepted it (2xx). Should not throw, but may. */
export type SendDraft = (text: string) => Promise<boolean>;

export interface DraftSync {
  /** The last text the server confirmed. */
  readonly saved: string;
  /** Record text known to be on the server already (e.g. the draft loaded with the page). */
  markSaved(text: string): void;
  /** True if `text` still needs saving. */
  isDirty(text: string): boolean;
  /**
   * Saves `text` unless it is already saved or the same text is already being sent.
   * Resolves 'saved', 'unchanged' (nothing to do) or 'failed' (still dirty; the next attempt will resend it).
   */
  save(text: string): Promise<SaveResult>;
}

export type SaveResult = 'saved' | 'unchanged' | 'failed';

/**
 * onResult is called after EVERY real save attempt ('saved' or 'failed'), whoever started it: the 30-second timer,
 * the tab-switch save or the page-close save. Anything shown to the candidate about saving (the "Autosave failed"
 * banner) should be driven from here, so a successful save from any path clears it. (It used to be cleared only by
 * the timer, so after a tab-switch save worked the banner stayed up.)
 */
export function createDraftSync(send: SendDraft, initial = '', onResult?: (result: 'saved' | 'failed', text: string) => void): DraftSync {
  let saved = initial;
  let sending: string | null = null;
  return {
    get saved() {
      return saved;
    },
    markSaved(text) {
      saved = text;
    },
    isDirty(text) {
      return text !== saved;
    },
    async save(text) {
      if (text === saved || text === sending) return 'unchanged';
      sending = text;
      let result: 'saved' | 'failed';
      try {
        const ok = await send(text);
        if (ok) saved = text;
        result = ok ? 'saved' : 'failed';
      } catch {
        result = 'failed';
      } finally {
        if (sending === text) sending = null;
      }
      onResult?.(result, text);
      return result;
    },
  };
}
