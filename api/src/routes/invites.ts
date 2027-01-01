// Recruiter side of invites: create (and optionally email) an invite link, list invites, revoke or resend a link,
// and set the final decision. Links expire if never opened; the raw token is never stored, only its hash.
import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool';
import { HttpError, notFound } from '../errors';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';
import { config } from '../config';
import { autoSubmitExpired } from '../session/autosubmit';
import { getEmail, inviteEmail } from '../email';
import { recordEvent } from '../audit';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const delivery = {
  // How long an unopened link stays valid. A session that has started is governed by its own deadline instead.
  expires_in_days: z.number().int().min(1).max(60).default(config.inviteExpiryDays),
  // Email the link to the candidate (when email is set up). The link is always returned to the recruiter too.
  send_email: z.boolean().default(true),
};
const inviteBody = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(254),
  ...delivery,
});
const resendBody = z.object(delivery);

const newToken = () => crypto.randomBytes(32).toString('base64url'); // 256 bits of randomness
const linkFor = (token: string) => `${config.webOrigin}/a/${token}`;

type EmailOutcome = { status: 'sent' | 'logged' | 'failed' | 'not_configured' | 'skipped'; error?: string };

/** Emails the link (if asked and possible) and records the attempt. Never stores the link itself. */
async function deliver(inviteId: string, link: string, kind: 'invite' | 'resend', sendEmail: boolean): Promise<EmailOutcome> {
  if (!sendEmail) return { status: 'skipped' };
  const sender = getEmail();
  if (!sender) return { status: 'not_configured' };
  const { rows } = await pool.query(
    `SELECT c.name, c.email, j.title, a.time_limit_minutes, i.expires_at
       FROM invites i JOIN candidates c ON c.id = i.candidate_id
       JOIN assessments a ON a.id = i.assessment_id JOIN jobs j ON j.id = a.job_id
      WHERE i.id = $1`,
    [inviteId],
  );
  const r = rows[0];
  const message = inviteEmail({ name: r.name, jobTitle: r.title, link, minutes: r.time_limit_minutes, expiresAt: r.expires_at });
  let outcome: EmailOutcome;
  try {
    outcome = { status: await sender.send({ to: r.email, ...message }) };
  } catch (err) {
    console.error(`Invite email to invite ${inviteId} failed:`, (err as Error).message);
    outcome = { status: 'failed', error: 'The email could not be sent. Copy the link and send it yourself.' };
  }
  await pool.query(
    `INSERT INTO email_log (invite_id, kind, to_email, status, provider, error) VALUES ($1, $2, $3, $4, $5, $6)`,
    [inviteId, kind, r.email, outcome.status, sender.name, outcome.error ?? null],
  );
  return outcome;
}

/** Loads an invite the recruiter owns (404 otherwise), locked for update when a transaction is given. */
async function ownedInviteForUpdate(db: Pick<typeof pool, 'query'>, inviteId: string, rid: string) {
  const { rows } = await db.query(
    `SELECT i.id, i.started_at, i.revoked_at, i.expires_at, j.id AS job_id, (s.id IS NOT NULL) AS submitted
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       JOIN jobs j ON j.id = a.job_id
       LEFT JOIN submissions s ON s.invite_id = i.id
      WHERE i.id = $1 AND j.recruiter_id = $2
      FOR UPDATE OF i`,
    [inviteId, rid],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

export const invitesRouter = Router();

// POST /jobs/:id/invites -> returns the candidate link ONCE (we only store its hash).
invitesRouter.post('/jobs/:id/invites', async (req, res) => {
  const rid = recruiterId(req);
  const job = await getOwnedJob(rid, idParam(req.params.id));
  const { name, email, expires_in_days, send_email } = inviteBody.parse(req.body);

  const token = newToken();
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
      `INSERT INTO invites (assessment_id, candidate_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id, created_at, expires_at`,
      [a.rows[0].id, candidateId, hashToken(token), expires_in_days],
    );
    await recordEvent(db, {
      jobId: job.id, inviteId: inv.rows[0].id, actorId: rid, action: 'invite_created',
      after: { expires_at: inv.rows[0].expires_at },
    });
    return inv.rows[0];
  });

  const link = linkFor(token);
  res.status(201).json({
    invite_id: result.id,
    link,
    expires_at: result.expires_at,
    email: await deliver(result.id, link, 'invite', send_email),
    note: 'Copy this link now. It cannot be shown again.',
  });
});

// GET /jobs/:id/invites -> invite status list for this job.
invitesRouter.get('/jobs/:id/invites', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  await autoSubmitExpired({ jobId: job.id });
  const { rows } = await pool.query(
    `SELECT i.id, c.name, c.email, i.created_at, i.started_at, i.deadline, i.final_status,
            i.expires_at, i.revoked_at,
            s.submitted_at, COALESCE(s.auto_submitted, false) AS auto_submitted,
            (s.id IS NULL AND i.deadline IS NOT NULL AND now() > i.deadline + $2::interval) AS expired,
            (i.started_at IS NULL AND i.expires_at IS NOT NULL AND now() > i.expires_at) AS link_expired,
            e.status AS email_status, e.created_at AS emailed_at
       FROM invites i
       LEFT JOIN LATERAL (
         SELECT status, created_at FROM email_log WHERE invite_id = i.id ORDER BY created_at DESC LIMIT 1
       ) e ON true
       JOIN assessments a ON a.id = i.assessment_id
       JOIN candidates c ON c.id = i.candidate_id
       LEFT JOIN submissions s ON s.invite_id = i.id
      WHERE a.job_id = $1
      ORDER BY i.created_at DESC`,
    [job.id, `${config.submitGraceSeconds} seconds`],
  );
  res.json(rows);
});

// POST /invites/:id/revoke -> the link stops working (unless the candidate already submitted). Undo with /restore.
invitesRouter.post('/invites/:id/revoke', async (req, res) => {
  const rid = recruiterId(req);
  const row = await withTransaction(async (db) => {
    const inv = await ownedInviteForUpdate(db, idParam(req.params.id), rid);
    if (inv.submitted) throw new HttpError(409, 'This candidate has already submitted; their answer stays on record');
    const { rows } = await db.query(
      'UPDATE invites SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1 RETURNING id, revoked_at',
      [inv.id],
    );
    if (!inv.revoked_at) {
      await recordEvent(db, { jobId: inv.job_id, inviteId: inv.id, actorId: rid, action: 'invite_revoked' });
    }
    return rows[0];
  });
  res.json(row);
});

// POST /invites/:id/restore -> undo a revoke. The ORIGINAL link works again and nothing else changes: not the token,
// not the expiry, and not the deadline of a session that had started (the clock kept running while it was revoked;
// restoring doesn't add time, so the recruiter can't quietly give one candidate longer than the others).
invitesRouter.post('/invites/:id/restore', async (req, res) => {
  const rid = recruiterId(req);
  const row = await withTransaction(async (db) => {
    const inv = await ownedInviteForUpdate(db, idParam(req.params.id), rid);
    if (!inv.revoked_at) throw new HttpError(409, 'This invite is not revoked');
    if (inv.submitted) throw new HttpError(409, 'This candidate has already submitted');
    const { rows } = await db.query(
      `UPDATE invites SET revoked_at = NULL WHERE id = $1 RETURNING id, revoked_at, started_at, deadline, expires_at`,
      [inv.id],
    );
    await recordEvent(db, {
      jobId: inv.job_id, inviteId: inv.id, actorId: rid, action: 'invite_restored',
      before: { revoked_at: inv.revoked_at }, after: { revoked_at: null, deadline: rows[0].deadline },
    });
    return rows[0];
  });
  res.json(row);
});

// POST /invites/:id/resend -> a NEW link (the old one stops working), new expiry, emailed again if asked.
// Not allowed once the candidate has started: changing the link mid-session would lock them out.
invitesRouter.post('/invites/:id/resend', async (req, res) => {
  const rid = recruiterId(req);
  const { expires_in_days, send_email } = resendBody.parse(req.body ?? {});
  const token = newToken();
  const row = await withTransaction(async (db) => {
    const inv = await ownedInviteForUpdate(db, idParam(req.params.id), rid);
    if (inv.submitted) throw new HttpError(409, 'This candidate has already submitted');
    if (inv.started_at) {
      // A new link would end a session that is under way, so it's refused. The message must match reality:
      // after a revoke the current link does NOT keep working (it used to say it did).
      throw new HttpError(409, inv.revoked_at
        ? 'The candidate has already started, so a new link would end their session. Use Restore to give them back their original link; their deadline stays the same.'
        : 'The candidate has already started; their current link keeps working until their time is up.');
    }
    const { rows } = await db.query(
      `UPDATE invites SET token_hash = $2, revoked_at = NULL, expires_at = now() + make_interval(days => $3)
        WHERE id = $1 RETURNING id, expires_at`,
      [inv.id, hashToken(token), expires_in_days],
    );
    await recordEvent(db, {
      jobId: inv.job_id, inviteId: inv.id, actorId: rid, action: 'invite_resent',
      before: { revoked_at: inv.revoked_at, expires_at: inv.expires_at }, after: { expires_at: rows[0].expires_at },
    });
    return rows[0];
  });
  const link = linkFor(token);
  res.json({
    invite_id: row.id,
    link,
    expires_at: row.expires_at,
    email: await deliver(row.id, link, 'resend', send_email),
    note: 'This is a new link; the previous one no longer works. Copy it now. It cannot be shown again.',
  });
});

// PATCH /invites/:id/decision -> the ONLY way a final status is ever set. No automatic decisions.
// A reject must say why (a person is turned away, so the reason has to exist for them and for an audit). Advance
// and hold may carry one. (Before, one mis-click rejected a candidate with no reason and no confirmation.)
const decisionBody = z
  .object({
    status: z.enum(['advance', 'hold', 'reject']),
    reason: z.string().trim().max(2000).optional(),
  })
  .refine((d) => d.status !== 'reject' || (d.reason?.length ?? 0) >= 5, {
    message: 'A reason (at least 5 characters) is required to reject a candidate',
    path: ['reason'],
  });

invitesRouter.patch('/invites/:id/decision', async (req, res) => {
  const { status, reason } = decisionBody.parse(req.body);
  const why = reason ? reason : null;
  const rid = recruiterId(req);
  const row = await withTransaction(async (db) => {
    const prev = await db.query(
      `SELECT i.id, i.final_status, i.decision_reason, j.id AS job_id
         FROM invites i JOIN assessments a ON a.id = i.assessment_id JOIN jobs j ON j.id = a.job_id
        WHERE i.id = $1 AND j.recruiter_id = $2
        FOR UPDATE OF i`,
      [idParam(req.params.id), rid],
    );
    const old = prev.rows[0];
    if (!old) throw notFound();
    const { rows } = await db.query(
      `UPDATE invites SET final_status = $2, decision_reason = $3, decided_at = now() WHERE id = $1
       RETURNING id, final_status, decision_reason, decided_at`,
      [old.id, status, why],
    );
    if (old.final_status !== status || (old.decision_reason ?? null) !== why) {
      await recordEvent(db, {
        jobId: old.job_id, inviteId: old.id, actorId: rid, action: 'decision',
        before: { status: old.final_status }, after: { status }, reason: why,
      });
    }
    return rows[0];
  });
  res.json(row);
});
