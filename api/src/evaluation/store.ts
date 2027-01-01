// Glue between the evaluation module and the database, run as a small Postgres-backed job queue.
//
//   submit ──► enqueueEvaluation() inserts status='pending' (same transaction as the submission)
//          ──► kickEvaluation() runs processEvaluation() in the background; the HTTP response does not wait
//   processEvaluation(): claim pending -> running (atomic UPDATE), call the LLM, then complete/fail
//                        ONLY if this worker still holds the claim. Nothing is ever deleted, so a completed
//                        evaluation and the recruiter's overrides can't be wiped by a racing retry.
//   sweepEvaluations(): re-queues 'running' rows whose lease ran out (crashed process) and submissions with no
//                       evaluation.
//
// Leases: a claim is held only while the worker keeps renewing lease_until (every LEASE_RENEW_MS). A server that
// crashes or is redeployed stops renewing, so its rows stop counting against the concurrency cap within one lease
// and the next sweep re-queues them. (Before, a dead row blocked a slot for 15 minutes, so a redeploy with a few
// evaluations in flight could freeze all grading for a quarter of an hour.)
//
// At most config.evalConcurrency evaluations run at once per process, so a cohort whose timers all expire together
// doesn't fire hundreds of simultaneous AI calls. If the provider still says "slow down" (429/529/5xx), the row
// goes back to 'pending' and the next sweep (every minute) retries it, instead of failing it for a manual retry.
//
// The input query loads ONLY task + rubric + answer: the candidates table is never joined.
import { Pool, PoolClient } from 'pg';
import { pool, withTransaction } from '../db/pool';
import { getLlm } from '../llm';
import { LlmOutputError, isTransientProviderError } from '../llm/types';
import { config } from '../config';
import { evaluate } from './evaluator';
import { EVALUATION_PROMPT_VERSION } from './prompt';
import { EvaluationInput } from './types';

type Db = Pick<PoolClient | Pool, 'query'>;

/** How long a claim lasts without renewal. Rows from before leases existed fall back to STALE_MINUTES. */
export const LEASE_SECONDS = 120;
const LEASE_RENEW_MS = 30_000;
const STALE_MINUTES = 15;
/** A row counts as held by a live worker while this is true. */
const LIVE_CLAIM = `(lease_until > now() OR (lease_until IS NULL AND started_at > now() - make_interval(mins => ${STALE_MINUTES})))`;
/**
 * After this many "try again later" errors in a row, it counts as a real failure. A recruiter Retry resets it.
 * With the backoff below the tries are spread over about 35 minutes, long enough to ride out a real outage.
 */
export const MAX_TRANSIENT_ATTEMPTS = 8;
/** Wait before try n+1 after a "try again later" error: 30 s, 1, 2, 4, 8 min, then every 10 min (or Retry-After). */
export function retryBackoffMs(transientAttempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, transientAttempts - 1), 10 * 60_000);
}
/** A pending row may only be claimed once its backoff has passed. */
const DUE = `(next_attempt_at IS NULL OR next_attempt_at <= now())`;
/** Advisory lock id that serializes claims across every API server sharing this database. */
const CLAIM_LOCK = 4_242_001;

/** Creates the pending evaluation for a submission. Call inside the transaction that inserts the submission. */
export async function enqueueEvaluation(db: Db, submissionId: string): Promise<void> {
  await db.query(
    `INSERT INTO evaluations (submission_id, status, model, prompt_version)
     VALUES ($1, 'pending', $2, $3) ON CONFLICT (submission_id) DO NOTHING`,
    [submissionId, getLlm().model, EVALUATION_PROMPT_VERSION],
  );
}

const inFlight = new Set<Promise<unknown>>();

// Adaptive concurrency (like TCP congestion control). Up to config.evalConcurrency evaluations call the AI at once.
// When the provider answers "slow down" (429/529/5xx), the limit drops by one and new calls pause for a cooldown;
// after a run of successes it creeps back up. Without this, a refused call frees its slot instantly, the next
// candidate grabs it and is refused too, and a whole cohort burns through its retries in seconds.
let limit = config.evalConcurrency;
let active = 0;
let successStreak = 0;
let pausedUntil = 0;
const waiting: (() => void)[] = [];
const SUCCESSES_TO_GROW = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function acquireSlot(): Promise<void> {
  if (active < limit && waiting.length === 0) active++;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // releaseSlot() hands the slot over
  // Respect a cooldown that started while we were waiting.
  while (Date.now() < pausedUntil) await sleep(pausedUntil - Date.now());
}
function releaseSlot(): void {
  if (active <= limit && waiting.length) waiting.shift()!(); // pass our slot straight on
  else active--;
  // The limit may have grown: start more waiters.
  while (active < limit && waiting.length) {
    active++;
    waiting.shift()!();
  }
}
function onProviderBusy(retryAfterMs: number): void {
  limit = Math.max(1, limit - 1);
  successStreak = 0;
  pausedUntil = Math.max(pausedUntil, Date.now() + retryAfterMs);
}
function onSuccess(): void {
  if (++successStreak >= SUCCESSES_TO_GROW && limit < config.evalConcurrency) {
    limit++;
    successStreak = 0;
  }
}

/** Current state of the throttle (for tests and logs). */
export function throttleState() {
  return { limit, active, waiting: waiting.length, pausedMs: Math.max(0, pausedUntil - Date.now()), peak: peakConcurrency };
}
/** Most evaluations ever observed running at once in this process (for tests). */
export let peakConcurrency = 0;
export function resetThrottle() {
  peakConcurrency = 0;
  limit = config.evalConcurrency;
  successStreak = 0;
  pausedUntil = 0;
}

/** Submissions queued or running in THIS process, so repeated sweeps don't queue the same one twice. */
const queued = new Set<string>();
/** Claims this process currently holds (evaluation id -> attempts), so a shutdown can hand them back. */
const held = new Map<string, number>();
/** Set on shutdown: no new claims; queued work stays pending in the database for another server. */
let draining = false;

/** Queues processing in the background (fire and forget). Errors are logged; the row stays recoverable. */
export function kickEvaluation(submissionId: string): void {
  if (draining || queued.has(submissionId)) return;
  queued.add(submissionId);
  const p: Promise<unknown> = (async () => {
    await acquireSlot();
    peakConcurrency = Math.max(peakConcurrency, active);
    let outcome: Awaited<ReturnType<typeof processEvaluation>> = 'skipped';
    try {
      if (!draining) outcome = await processEvaluation(submissionId);
      if (outcome === 'completed') onSuccess();
      if (typeof outcome === 'object') onProviderBusy(outcome.retryAfterMs);
    } finally {
      queued.delete(submissionId);
      releaseSlot();
    }
    // Finished one: pull the next waiting job right away instead of waiting for the next sweep. Not after a
    // provider refusal (the cooldown applies) or a deferral (another server is at the shared limit).
    if (outcome === 'completed' || outcome === 'failed') await pullNext();
  })()
    .catch((err) => console.error(`Evaluation worker crashed for ${submissionId}:`, (err as Error).message))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
}

/** Queues the oldest pending evaluations this process isn't already handling, up to its free slots. */
async function pullNext(): Promise<void> {
  const free = limit - active - waiting.length;
  if (free <= 0) return;
  const { rows } = await pool.query(
    `SELECT submission_id FROM evaluations
      WHERE status = 'pending' AND ${DUE} AND NOT (submission_id = ANY($1::uuid[]))
      ORDER BY created_at LIMIT $2`,
    [[...queued], free],
  );
  rows.forEach((r) => kickEvaluation(r.submission_id));
}

/** Waits until every background evaluation started in this process has finished (tests). */
export async function settleEvaluations(): Promise<void> {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}

/**
 * Graceful shutdown. Stops taking work, lets evaluations that are already talking to the AI finish for up to
 * `graceMs`, then hands any claim still held back to the queue so another server picks it up at once. Jobs that
 * were only waiting for a slot never started and simply stay pending. (Before, shutdown waited for the whole
 * local queue, which could be hundreds of jobs, and the platform killed the process mid-way.)
 */
export async function drainEvaluations(graceMs = 20_000): Promise<void> {
  draining = true;
  // Wake every waiter: each one sees `draining` and leaves without claiming anything.
  while (waiting.length) {
    active++;
    waiting.shift()!();
  }
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    settleEvaluations(),
    new Promise<void>((r) => { timer = setTimeout(r, graceMs); }),
  ]);
  clearTimeout(timer);
  await releaseHeldClaims();
}

async function releaseHeldClaims(): Promise<void> {
  for (const [id, attempts] of held) {
    await pool
      .query(`UPDATE evaluations SET status = 'pending', lease_until = NULL WHERE id = $1 AND status = 'running' AND attempts = $2`, [id, attempts])
      .catch((err) => console.error(`Could not release evaluation ${id}:`, (err as Error).message));
  }
  held.clear();
}

/** For tests: undo drainEvaluations(). */
export function resumeEvaluations(): void {
  draining = false;
}

/** How long the provider asked us to wait (Retry-After header), else a default cooldown. */
function retryAfterMs(err: unknown): number {
  const headers = (err as { headers?: Record<string, string> | Headers } | null)?.headers;
  const raw = headers instanceof Headers ? headers.get('retry-after') : headers?.['retry-after'];
  const secs = Number(raw);
  const ms = Number.isFinite(secs) && secs > 0 ? secs * 1000 : config.evalCooldownMs;
  return Math.min(ms, 120_000);
}

/** Recruiter retry: only a FAILED evaluation can go back to pending. Returns false if it isn't failed. */
export async function requeueFailed(submissionId: string, db: Db = pool): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE evaluations SET status = 'pending', error = NULL, transient_attempts = 0, next_attempt_at = NULL
      WHERE submission_id = $1 AND status = 'failed' RETURNING id`,
    [submissionId],
  );
  return rows.length > 0;
}

export async function processEvaluation(submissionId: string): Promise<'completed' | 'failed' | 'skipped' | 'deferred' | { requeued: true; retryAfterMs: number }> {
  const llm = getLlm();

  // Atomic claim, capped across ALL API servers: the count of running evaluations is checked under a database-wide
  // advisory lock, so EVAL_CONCURRENCY is a global limit even with several servers (each one's in-memory throttle
  // only sees itself). If the cap is reached the job stays pending; the next finished job or sweep picks it up.
  const claim = await withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [CLAIM_LOCK]);
    const running = await db.query(`SELECT count(*)::int AS n FROM evaluations WHERE status = 'running' AND ${LIVE_CLAIM}`);
    if (running.rows[0].n >= config.evalConcurrency) return 'full' as const;
    return db.query(
      `UPDATE evaluations
          SET status = 'running', started_at = now(), lease_until = now() + make_interval(secs => $4),
              attempts = attempts + 1, model = $2, prompt_version = $3, error = NULL
        WHERE submission_id = $1 AND status = 'pending' AND ${DUE}
        RETURNING id, attempts, transient_attempts`,
      [submissionId, llm.model, EVALUATION_PROMPT_VERSION, LEASE_SECONDS],
    );
  });
  if (claim === 'full') return 'deferred';
  if (!claim.rows[0]) return 'skipped';
  const { id: evaluationId, attempts, transient_attempts: transientSoFar } = claim.rows[0];
  // Every later write is conditional on still holding this exact claim.
  const stillOurs = `id = $1 AND status = 'running' AND attempts = $2`;
  held.set(evaluationId, attempts);
  // Keep the lease alive while the AI works (a slow grading can take minutes).
  const renew = setInterval(() => {
    pool
      .query(`UPDATE evaluations SET lease_until = now() + make_interval(secs => $3) WHERE ${stillOurs}`, [evaluationId, attempts, LEASE_SECONDS])
      .catch((err) => console.warn(`Lease renewal failed for ${submissionId}:`, (err as Error).message));
  }, LEASE_RENEW_MS);
  renew.unref();
  try {
    return await runClaimed(submissionId, evaluationId, attempts, transientSoFar, stillOurs);
  } finally {
    clearInterval(renew);
    held.delete(evaluationId);
  }
}

async function runClaimed(
  submissionId: string, evaluationId: string, attempts: number, transientSoFar: number, stillOurs: string,
): Promise<'completed' | 'failed' | 'skipped' | { requeued: true; retryAfterMs: number }> {
  const llm = getLlm();
  let rows;
  try {
    ({ rows } = await pool.query(
    `SELECT s.answer_text, a.task_title, a.instructions, a.rubric
       FROM submissions s
       JOIN invites i ON i.id = s.invite_id
       JOIN assessments a ON a.id = i.assessment_id
      WHERE s.id = $1`,
    [submissionId],
  ));
  } catch (err) {
    // A database hiccup before grading started: hand the claim back instead of leaving the row 'running'.
    await pool
      .query(`UPDATE evaluations SET status = 'pending', lease_until = NULL WHERE ${stillOurs}`, [evaluationId, attempts])
      .catch(() => undefined); // if even this fails, the lease runs out and the sweep re-queues it
    throw err;
  }
  const input: EvaluationInput = {
    task: { title: rows[0].task_title, instructions: rows[0].instructions },
    rubric: rows[0].rubric,
    answer: rows[0].answer_text,
  };

  let result;
  try {
    result = await evaluate(llm, input);
  } catch (err) {
    if (isTransientProviderError(err) && transientSoFar + 1 < MAX_TRANSIENT_ATTEMPTS) {
      // Busy or unreachable, not broken: queue it again, but not before its backoff (or the provider's Retry-After)
      // has passed. Sweeps and finished jobs skip it until then, so extra sweeps can't use up its tries early.
      const waitMs = Math.max(retryBackoffMs(transientSoFar + 1), retryAfterMs(err));
      console.warn(`Evaluation for ${submissionId} hit a temporary provider error (try ${transientSoFar + 1}); retrying in ${Math.round(waitMs / 1000)} s.`);
      await pool.query(
        `UPDATE evaluations SET status = 'pending', lease_until = NULL, error = NULL, transient_attempts = transient_attempts + 1,
                next_attempt_at = now() + make_interval(secs => $3)
          WHERE ${stillOurs}`,
        [evaluationId, attempts, waitMs / 1000],
      );
      return { requeued: true, retryAfterMs: retryAfterMs(err) };
    }
    const message =
      err instanceof LlmOutputError ? err.message : 'AI provider error. The recruiter can retry the evaluation.';
    console.error(`Evaluation failed for submission ${submissionId}:`, (err as Error).message);
    // Failed for good: give the recruiter one row per criterion to score by hand (the results page offers that).
    const out = await withTransaction(async (db) => {
      const failed = await db.query(
        `UPDATE evaluations SET status = 'failed', lease_until = NULL, next_attempt_at = NULL, error = $3, completed_at = now()
          WHERE ${stillOurs} RETURNING id`,
        [evaluationId, attempts, message.slice(0, 1000)],
      );
      if (!failed.rows[0]) return 'skipped' as const;
      for (const c of input.rubric) {
        await db.query(
          `INSERT INTO criterion_scores (evaluation_id, name, weight, ai_score, evidence, reason, status, review_note)
           VALUES ($1, $2, $3, NULL, '[]', '', 'needs_review', $4)
           ON CONFLICT (evaluation_id, name) DO NOTHING`,
          [evaluationId, c.name, c.weight, 'AI grading failed. Score this criterion yourself, or retry the AI evaluation.'],
        );
      }
      return 'failed' as const;
    });
    return out;
  }

  return withTransaction(async (db) => {
    const done = await db.query(
      `UPDATE evaluations
          SET status = 'completed', ai_total = $3, scored_weight = $4, injection_suspected = $5, served_model = $6,
              lease_until = NULL, completed_at = now()
        WHERE ${stillOurs} RETURNING id`,
      [evaluationId, attempts, result.total, result.scoredWeight, result.injectionSuspected, result.model],
    );
    if (!done.rows[0]) return 'skipped' as const; // lost the claim (re-queued as stale); the other worker owns it now
    for (const c of result.criteria) {
      await db.query(
        // Upsert: after a failure the recruiter may already have scored the placeholder rows by hand. The AI's
        // proposal fills in next to their overrides; it never replaces them.
        `INSERT INTO criterion_scores (evaluation_id, name, weight, ai_score, evidence, reason, status, review_note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (evaluation_id, name) DO UPDATE SET
           weight = EXCLUDED.weight, ai_score = EXCLUDED.ai_score, evidence = EXCLUDED.evidence,
           reason = EXCLUDED.reason, status = EXCLUDED.status, review_note = EXCLUDED.review_note`,
        [evaluationId, c.name, c.weight, c.aiScore, JSON.stringify(c.evidence), c.reason, c.status, c.reviewNote],
      );
    }
    return 'completed' as const;
  });
}

/** Queued per sweep. The in-memory throttle runs them at a safe pace; kicks are de-duplicated, so this only bounds
 * memory. (It was 25 a minute, so a 200-person backlog took about 8 minutes to drain.) */
const SWEEP_BATCH = 1000;

/** Recovers work after a crash or restart. Safe to call often and from several processes. */
export async function sweepEvaluations(): Promise<number> {
  await pool.query(`UPDATE evaluations SET status = 'pending', lease_until = NULL WHERE status = 'running' AND NOT ${LIVE_CLAIM}`);
  // Submissions that never got an evaluation row (e.g. created before migration 003 by a crashed request).
  await pool.query(
    `INSERT INTO evaluations (submission_id, status, model, prompt_version)
     SELECT s.id, 'pending', $1, $2 FROM submissions s
      WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.submission_id = s.id)
     ON CONFLICT (submission_id) DO NOTHING`,
    [getLlm().model, EVALUATION_PROMPT_VERSION],
  );
  const { rows } = await pool.query(
    `SELECT submission_id FROM evaluations WHERE status = 'pending' AND ${DUE} ORDER BY created_at LIMIT $1`,
    [SWEEP_BATCH],
  );
  rows.forEach((r) => kickEvaluation(r.submission_id));
  return rows.length;
}
