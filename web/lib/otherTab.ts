// The same invite link open in two tabs: the first Submit wins, and the other tab's text is never sent.

export const SUBMITTED_ELSEWHERE =
  'Your answer was already submitted from another tab or window, so the text in this tab was not sent. ' +
  'It is shown below if you want to copy it.';

/** The server refused this submit because a submission already exists (lib/api.ts ApiError, status 409). */
export function isAlreadySubmitted(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { status, message } = e as { status?: unknown; message?: unknown };
  return status === 409 && message === 'Already submitted';
}
