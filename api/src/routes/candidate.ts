// Public candidate routes. Auth = possession of the secret invite token in the URL.
// All timing decisions use the DATABASE clock (now()), never the browser's.
import { Request, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool';
import { HttpError, notFound } from '../errors';
import { config } from '../config';
import { hashToken } from './invites';
import { enqueueEvaluation, kickEvaluation } from '../evaluation/store';
import { autoSubmitExpired } from '../session/autosubmit';
import { clientIp } from '../middleware/clientIp';

export const candidateRouter = Router();

// Abuse protection, keyed on the invite TOKEN, not the IP. Behind a hosting proxy (or a shared office / bootcamp
// network) every candidate can share one IP, and an IP limit would then make a big cohort block each other.
// Submitting is never rate-limited: it is one request per invite, and losing it at the deadline costs a candidate
// their work. A loose per-IP cap stays only as a flood guard. Tokens are 256-bit, so guessing them is infeasible.
//
// Addresses come from clientIp(), like the login limits: behind the web proxy req.ip is the web server for everyone,
// so the flood guard would otherwise be one bucket for every candidate on the site.
export function publicRateLimiters(opts: { perTokenPerMin: number; perIpPerMin: number }) {
  const tokenOf = (req: Request) => /^\/a\/([^/]+)/.exec(req.path)?.[1];
  const isSubmit = (req: Request) => req.method === 'POST' && /^\/a\/[^/]+\/submit\/?$/i.test(req.path);
  const addr = (req: Request) => ipKeyGenerator(clientIp(req));
  const common = {
    windowMs: 60 * 1000, standardHeaders: true as const, legacyHeaders: false, skip: isSubmit,
    validate: { xForwardedForHeader: false }, // keyed on clientIp(), not on X-Forwarded-For
  };
  return [
    rateLimit({
      ...common,
      limit: opts.perTokenPerMin,
      keyGenerator: (req) => {
        const token = tokenOf(req);
        return token ? `t:${hashToken(token)}` : `ip:${addr(req)}`;
      },
    }),
    rateLimit({ ...common, limit: opts.perIpPerMin, keyGenerator: (req) => `ip:${addr(req)}` }),
  ];
}

candidateRouter.use(
  ...publicRateLimiters(
    config.isTest ? { perTokenPerMin: 10_000, perIpPerMin: 100_000 } : { perTokenPerMin: 60, perIpPerMin: 3_000 },
  ),
);

const GRACE = `${config.submitGraceSeconds} seconds`;

function validToken(token: unknown): token is string {
  return typeof token === 'string' && token.length >= 20 && token.length <= 100;
}

/** Loads the invite + assessment for a raw token. Candidate PII is NOT selected. */
async function loadByToken(token: string) {
  if (!validToken(token)) throw notFound();
  const tokenHash = hashToken(token);
  // If time ran out with a saved draft, the draft becomes the submission (no work is lost).
  await autoSubmitExpired({ tokenHash });
  const { rows } = await pool.query(
    `SELECT i.id, i.started_at, i.deadline, i.draft_text, i.draft_saved_at,
            a.task_title, a.instructions, a.time_limit_minutes,
            s.submitted_at, s.auto_submitted, i.revoked_at,
            (i.started_at IS NULL AND i.expires_at IS NOT NULL AND now() > i.expires_at) AS link_expired,
            now() AS server_now,
            (i.deadline IS NOT NULL AND now() > i.deadline + $2::interval) AS expired
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       LEFT JOIN submissions s ON s.invite_id = i.id
      WHERE i.token_hash = $1`,
    [tokenHash, GRACE],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

type State = 'not_started' | 'in_progress' | 'submitted' | 'expired' | 'revoked' | 'link_expired';
function stateOf(row: any): State {
  if (row.submitted_at) return 'submitted';
  if (row.revoked_at) return 'revoked';
  if (row.link_expired) return 'link_expired';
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
    grace_seconds: config.submitGraceSeconds,
    draft_text: state === 'in_progress' ? row.draft_text ?? '' : null,
    submitted_at: row.submitted_at,
    auto_submitted: !!row.auto_submitted,
  };
}

candidateRouter.get('/a/:token', async (req, res) => {
  res.json(view(await loadByToken(req.params.token)));
});

// Start the timer. Idempotent: calling twice never resets the deadline.
const CLOSED: Partial<Record<State, string>> = {
  revoked: 'This invite was withdrawn by the recruiter',
  link_expired: 'This invite link has expired. Ask the recruiter for a new one',
};

candidateRouter.post('/a/:token/start', async (req, res) => {
  const row = await loadByToken(req.params.token);
  const closed = CLOSED[stateOf(row)];
  if (closed) throw new HttpError(410, closed);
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

// Autosave. Only accepted while the session is running (deadline + grace, by the DB clock).
candidateRouter.put('/a/:token/draft', async (req, res) => {
  const { text } = draftBody.parse(req.body);
  if (!validToken(req.params.token)) throw notFound();
  const { rows } = await pool.query(
    `UPDATE invites i SET draft_text = $2, draft_saved_at = now()
      WHERE i.token_hash = $1 AND i.started_at IS NOT NULL AND now() <= i.deadline + $3::interval
        AND i.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.invite_id = i.id)
      RETURNING draft_saved_at`,
    [hashToken(req.params.token), text, GRACE],
  );
  if (!rows[0]) {
    const row = await loadByToken(req.params.token); // 404 for unknown tokens
    throw new HttpError(409, `Cannot save: session is ${stateOf(row).replace('_', ' ')}`);
  }
  res.json({ saved_at: rows[0].draft_saved_at });
});

const submitBody = z.object({ answer: z.string().trim().min(1).max(50000) });

candidateRouter.post('/a/:token/submit', async (req, res) => {
  const { answer } = submitBody.parse(req.body);
  const row = await loadByToken(req.params.token);
  const closed = CLOSED[stateOf(row)];
  if (closed) throw new HttpError(410, closed);

  const submission = await withTransaction(async (db) => {
    // Lock the invite row so concurrent submits are serialized.
    const { rows } = await db.query(
      `SELECT started_at, revoked_at, now() <= deadline + $2::interval AS on_time
         FROM invites WHERE id = $1 FOR UPDATE`,
      [row.id, GRACE],
    );
    if (rows[0].revoked_at) throw new HttpError(410, CLOSED.revoked!); // revoked while this request was in flight
    if (!rows[0].started_at) throw new HttpError(409, 'Session has not been started');
    if (!rows[0].on_time) throw new HttpError(403, 'Time limit exceeded; submission rejected');
    try {
      const s = await db.query(
        'INSERT INTO submissions (invite_id, answer_text) VALUES ($1, $2) RETURNING id, submitted_at',
        [row.id, answer],
      );
      // The evaluation job is created in the SAME transaction, so a submission can never exist without one.
      await enqueueEvaluation(db, s.rows[0].id);
      return s.rows[0];
    } catch (err: any) {
      if (err.code === '23505') throw new HttpError(409, 'Already submitted');
      throw err;
    }
  });

  // The candidate gets an immediate answer; AI grading happens in the background.
  kickEvaluation(submission.id);
  res.status(201).json({ submitted_at: submission.submitted_at });
});
