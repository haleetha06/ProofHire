// When time runs out the page submits the answer by itself. If that request fails, it must not just give up: the
// server only falls back to the last autosaved draft, so anything typed since that save (up to 30 s) would be lost.

/** Longest an answer may be (the API's limit, in JavaScript string length). */
export const MAX_ANSWER_CHARS = 50_000;

/** The server keeps a session open this long after the deadline (config.submitGraceSeconds in the API). */
export const SUBMIT_GRACE_MS = 30_000;
export const SUBMIT_RETRY_EVERY_MS = 3_000;

/**
 * Should the automatic submit try again?
 * status: HTTP status of the failure, 0 if the server could not be reached.
 * msLeftInGrace: time until the server stops accepting this answer (server clock).
 */
export function shouldRetryAutoSubmit(status: number, msLeftInGrace: number): boolean {
  // A definite "no" won't change: already submitted (409), too late (403), withdrawn (410), invalid (400/413).
  const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
  if (permanent) return false;
  // Leave room for the request itself before the window closes.
  return msLeftInGrace > SUBMIT_RETRY_EVERY_MS;
}
