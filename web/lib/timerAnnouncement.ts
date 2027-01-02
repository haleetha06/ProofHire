// What a screen reader should hear about the countdown. Reading the timer every second made the page unusable
// with a screen reader, so only two moments are announced: 5 minutes left and 1 minute left.
const MARKS = [
  { ms: 5 * 60_000, text: '5 minutes left.' },
  { ms: 60_000, text: '1 minute left.' },
];

/** The announcement for a tick from prevMs to nowMs left, or null. prevMs is null on the first tick. */
export function timerAnnouncement(prevMs: number | null, nowMs: number): string | null {
  if (prevMs === null || nowMs <= 0) return null;
  let text: string | null = null;
  for (const m of MARKS) if (prevMs > m.ms && nowMs <= m.ms) text = m.text; // the latest mark crossed wins
  return text;
}
