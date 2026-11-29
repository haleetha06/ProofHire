// Public candidate routes. Auth = possession of the secret invite token in the URL.
// All timing decisions use the DATABASE clock (now()), never the browser's.
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool';
import { HttpError, notFound } from '../errors';
import { config } from '../config';
import { hashToken } from './invites';
import { evaluateAndStore } from '../evaluation/store';

export const candidateRouter = Router();

const GRACE = `${config.submitGraceSeconds} seconds`;

/** Loads the invite + assessment for a raw token. Candidate PII is NOT selected. */
async function loadByToken(token: string) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw notFound();
  const { rows } = await pool.query(
    `SELECT i.id, i.started_at, i.deadline, i.draft_text, i.draft_saved_at,
            a.task_title, a.instructions, a.time_limit_minutes,
            s.submitted_at,
            now() AS server_now,
            (i.deadline IS NOT NULL AND now() > i.deadline + $2::interval) AS expired
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       LEFT JOIN submissions s ON s.invite_id = i.id
      WHERE i.token_hash = $1`,
    [hashToken(token), GRACE],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

function stateOf(row: any): 'not_started' | 'in_progress' | 'submitted' | 'expired' {
  if (row.submitted_at) return 'submitted';
  if (!row.started_at) return 'not_started';
  return row.expired ? 'expired' : 'in_progress';
}

function view(row: any) {
  const state = stateOf(row);
  return {
    state,
    task: { title: row.task_title, time_limit_minutes: row.time_limit_minutes,
            // Instructions are only revealed once the clock is running (fairness).
            instructions: row.started_at ? row.instructions : null },
    started_at: row.started_at,
    deadline: row.deadline,
    server_now: row.server_now,
    draft_text: state === 'in_progress' ? row.draft_text ?? '' : null,
    submitted_at: row.submitted_at,
  };
}

candidateRouter.get('/a/:token', async (req, res) => {
  res.json(view(await loadByToken(req.params.token)));
});

// Start the timer. Idempotent: calling twice never resets the deadline.
candidateRouter.post('/a/:token/start', async (req, res) => {
  const row = await loadByToken(req.params.token);
  await pool.query(
    `UPDATE invites i
        SET started_at = now(), deadline = now() + make_interval(mins => a.time_limit_minutes)
       FROM assessments a
      WHERE i.id = $1 AND a.id = i.assessment_id AND i.started_at IS NULL`,
    [row.id],
  );
  res.json(view(await loadByToken(req.params.token)));
});

const draftBody = z.object({ text: z.string().max(50000) });

// Autosave. Only accepted while the session is running.
candidateRouter.put('/a/:token/draft', async (req, res) => {
  const { text } = draftBody.parse(req.body);
  const row = await loadByToken(req.params.token);
  const { rows } = await pool.query(
    `UPDATE invites SET draft_text = $2, draft_saved_at = now()
      WHERE id = $1 AND started_at IS NOT NULL AND now() <= deadline + $3::interval
        AND NOT EXISTS (SELECT 1 FROM submissions WHERE invite_id = $1)
      RETURNING draft_saved_at`,
    [row.id, text, GRACE],
  );
  if (!rows[0]) throw new HttpError(409, `Cannot save: session is ${stateOf(row).replace('_', ' ')}`);
  res.json({ saved_at: rows[0].draft_saved_at });
});

const submitBody = z.object({ answer: z.string().trim().min(1).max(50000) });

candidateRouter.post('/a/:token/submit', async (req, res) => {
  const { answer } = submitBody.parse(req.body);
  const row = await loadByToken(req.params.token);

  const submission = await withTransaction(async (db) => {
    // Lock the invite row so concurrent submits are serialized.
    const { rows } = await db.query(
      `SELECT started_at, now() <= deadline + $2::interval AS on_time
         FROM invites WHERE id = $1 FOR UPDATE`,
      [row.id, GRACE],
    );
    if (!rows[0].started_at) throw new HttpError(409, 'Session has not been started');
    if (!rows[0].on_time) throw new HttpError(403, 'Time limit exceeded; submission rejected');
    try {
      const s = await db.query(
        'INSERT INTO submissions (invite_id, answer_text) VALUES ($1, $2) RETURNING id, submitted_at',
        [row.id, answer],
      );
      return s.rows[0];
    } catch (err: any) {
      if (err.code === '23505') throw new HttpError(409, 'Already submitted');
      throw err;
    }
  });

  // Evaluate after the submission is safely committed. Failures are recorded, never lost.
  await evaluateAndStore(submission.id);
  res.status(201).json({ submitted_at: submission.submitted_at });
});
