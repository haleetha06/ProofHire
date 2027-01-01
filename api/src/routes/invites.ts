// Recruiter side of invites: create an invite link for a candidate, list invites, set final decision.
import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool';
import { HttpError, notFound } from '../errors';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';
import { config } from '../config';
import { autoSubmitExpired } from '../session/autosubmit';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const inviteBody = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(254),
});

export const invitesRouter = Router();

// POST /jobs/:id/invites -> returns the candidate link ONCE (we only store its hash).
invitesRouter.post('/jobs/:id/invites', async (req, res) => {
  const rid = recruiterId(req);
  const job = await getOwnedJob(rid, idParam(req.params.id));
  const { name, email } = inviteBody.parse(req.body);

  const token = crypto.randomBytes(32).toString('base64url'); // 256 bits of randomness
  const result = await withTransaction(async (db) => {
    const a = await db.query('SELECT id, status FROM assessments WHERE job_id = $1', [job.id]);
    if (a.rows[0]?.status !== 'approved') throw new HttpError(409, 'Approve the assessment before inviting candidates');
    // One candidate record per (recruiter, email). The advisory lock serializes concurrent invites for the
    // same email, so two parallel requests can't both create a record or both create an invite.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${rid}:${email}`]);
    const existing = await db.query(
      'SELECT id FROM candidates WHERE recruiter_id = $1 AND lower(email) = $2 ORDER BY created_at LIMIT 1',
      [rid, email],
    );
    const candidateId: string =
      existing.rows[0]?.id ??
      (await db.query('INSERT INTO candidates (recruiter_id, name, email) VALUES ($1, $2, $3) RETURNING id', [rid, name, email]))
        .rows[0].id;

    // Same person, same job: refuse. (Checked by email, so legacy duplicate candidate rows are covered too.)
    const dup = await db.query(
      `SELECT 1 FROM invites i JOIN candidates c ON c.id = i.candidate_id
        WHERE i.assessment_id = $1 AND c.recruiter_id = $2 AND lower(c.email) = $3`,
      [a.rows[0].id, rid, email],
    );
    if (dup.rows[0]) throw new HttpError(409, `${email} has already been invited to this job`);

    const inv = await db.query(
      'INSERT INTO invites (assessment_id, candidate_id, token_hash) VALUES ($1, $2, $3) RETURNING id, created_at',
      [a.rows[0].id, candidateId, hashToken(token)],
    );
    return inv.rows[0];
  });

  res.status(201).json({
    invite_id: result.id,
    link: `${config.webOrigin}/a/${token}`,
    note: 'Copy this link now. It cannot be shown again.',
  });
});

// GET /jobs/:id/invites -> invite status list for this job.
invitesRouter.get('/jobs/:id/invites', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  await autoSubmitExpired({ jobId: job.id });
  const { rows } = await pool.query(
    `SELECT i.id, c.name, c.email, i.created_at, i.started_at, i.deadline, i.final_status,
            s.submitted_at, COALESCE(s.auto_submitted, false) AS auto_submitted,
            (s.id IS NULL AND i.deadline IS NOT NULL AND now() > i.deadline + $2::interval) AS expired
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       JOIN candidates c ON c.id = i.candidate_id
       LEFT JOIN submissions s ON s.invite_id = i.id
      WHERE a.job_id = $1
      ORDER BY i.created_at DESC`,
    [job.id, `${config.submitGraceSeconds} seconds`],
  );
  res.json(rows);
});

// PATCH /invites/:id/decision -> the ONLY way a final status is ever set. No automatic decisions.
const decisionBody = z.object({ status: z.enum(['advance', 'hold', 'reject']) });

invitesRouter.patch('/invites/:id/decision', async (req, res) => {
  const { status } = decisionBody.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE invites i SET final_status = $3, decided_at = now()
       FROM assessments a, jobs j
      WHERE i.id = $1 AND a.id = i.assessment_id AND j.id = a.job_id AND j.recruiter_id = $2
      RETURNING i.id, i.final_status, i.decided_at`,
    [idParam(req.params.id), recruiterId(req), status],
  );
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
});
