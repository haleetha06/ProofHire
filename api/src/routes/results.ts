// Recruiter review: ranked results (decision support), per-criterion overrides, evaluation retry.
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool';
import { recordEvent } from '../audit';
import { HttpError, notFound } from '../errors';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';
import { scoredWeight, weightedTotal } from '../evaluation/verify';
import { kickEvaluation, requeueFailed } from '../evaluation/store';
import { autoSubmitExpired } from '../session/autosubmit';

export const resultsRouter = Router();

/**
 * Where a submission sits on the results page.
 *  ranked       every criterion has a usable score (verified AI score or recruiter override) -> comparable total
 *  needs_review at least one criterion needs a human before a total exists. NOT ranked below anyone:
 *               it is shown in its own group, so an answer flagged by a false positive is never buried.
 *  evaluating   AI grading is queued or running
 *  failed       AI grading failed; the recruiter can retry, or score every criterion by hand (then it is ranked)
 */
type RankingStatus = 'ranked' | 'needs_review' | 'evaluating' | 'failed';
const GROUP_ORDER: Record<RankingStatus, number> = { ranked: 0, needs_review: 1, evaluating: 2, failed: 3 };

resultsRouter.get('/jobs/:id/results', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  await autoSubmitExpired({ jobId: job.id }); // expired sessions with a saved draft show up here

  const { rows: subs } = await pool.query(
    // Blind review: names and emails are NOT loaded here. The page shows "Candidate 3F9A2C" until the recruiter
    // asks for names through POST /jobs/:id/reveal-names, which is recorded in the audit log. (Before, the names
    // came with every result and were only hidden by the browser, so the blind review was cosmetic.)
    `SELECT i.id AS invite_id, i.final_status, i.decided_at, i.decision_reason,
            s.id AS submission_id, s.answer_text, s.submitted_at, s.auto_submitted,
            e.id AS evaluation_id, e.status AS evaluation_status, COALESCE(e.served_model, e.model) AS model,
            e.model AS requested_model, e.prompt_version,
            e.ai_total, e.scored_weight, e.injection_suspected, e.error, e.attempts
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       JOIN submissions s ON s.invite_id = i.id
       LEFT JOIN evaluations e ON e.submission_id = s.id
      WHERE a.job_id = $1`,
    [job.id],
  );

  const evalIds = subs.map((s) => s.evaluation_id).filter(Boolean);
  const { rows: crit } = evalIds.length
    ? await pool.query(
        `SELECT id, evaluation_id, name, weight, ai_score, evidence, reason, status, review_note,
                override_score, override_reason, overridden_at
           FROM criterion_scores WHERE evaluation_id = ANY($1) ORDER BY weight DESC, name`,
        [evalIds],
      )
    : { rows: [] as any[] };

  const results = subs.map((s) => {
    const criteria = crit
      .filter((c) => c.evaluation_id === s.evaluation_id)
      .map((c) => ({
        ...c,
        // Recruiter override wins; a needs_review AI score only counts once a human has overridden it.
        effective_score: c.override_score ?? (c.status === 'ok' ? c.ai_score : null),
      }));
    const effective = criteria.map((c) => ({ weight: c.weight, score: c.effective_score }));
    const adjustedTotal = criteria.length ? weightedTotal(effective) : null;
    const status: string | undefined = s.evaluation_status;

    // A failed AI grading that the recruiter has scored by hand on every criterion is complete and comparable.
    const ranking_status: RankingStatus =
      status === 'failed' ? (adjustedTotal === null ? 'failed' : 'ranked')
      : status !== 'completed' ? 'evaluating'
      : adjustedTotal === null ? 'needs_review'
      : 'ranked';

    return {
      invite_id: s.invite_id,
      // Stable pseudonym for blind review (from the submission id, which says nothing about the person).
      alias: `Candidate ${String(s.submission_id).replace(/-/g, '').slice(0, 6).toUpperCase()}`,
      submission: {
        id: s.submission_id, answer_text: s.answer_text, submitted_at: s.submitted_at,
        auto_submitted: s.auto_submitted,
      },
      evaluation: s.evaluation_id
        ? {
            status,
            // The model that actually graded it (the API can fall back to another model than the one requested).
            model: s.model,
            requested_model: s.requested_model,
            prompt_version: s.prompt_version,
            attempts: s.attempts,
            // AI-only total: proposed only when every criterion passed verification.
            ai_total: s.ai_total === null ? null : Number(s.ai_total),
            // Total after recruiter overrides. null until every criterion has a usable score.
            adjusted_total: adjustedTotal,
            // % of rubric weight that has a usable score right now (AI-verified or overridden).
            coverage: criteria.length ? scoredWeight(effective) : 0,
            injection_suspected: s.injection_suspected,
            needs_review_count: criteria.filter((c) => c.status === 'needs_review' && c.override_score === null).length,
            error: s.error,
          }
        : null,
      criteria,
      ranking_status,
      rank: null as number | null,
      tied: false,
      final_status: s.final_status,
      decision_reason: s.decision_reason,
      decided_at: s.decided_at,
    };
  });

  // Rank ONLY complete, comparable totals (human overrides included). Equal totals share a rank ("1, 2, 2, 4"):
  // the order inside a tie is by submission time for display only and must not read as "better". (Before, a tie
  // got distinct ranks, so whoever submitted first looked ahead of an equally good candidate.)
  results.sort((a, b) =>
    GROUP_ORDER[a.ranking_status] - GROUP_ORDER[b.ranking_status] ||
    (b.evaluation?.adjusted_total ?? 0) - (a.evaluation?.adjusted_total ?? 0) ||
    new Date(a.submission.submitted_at).getTime() - new Date(b.submission.submitted_at).getTime(),
  );
  const ranked = results.filter((r) => r.ranking_status === 'ranked');
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1];
    r.rank = prev && prev.evaluation!.adjusted_total === r.evaluation!.adjusted_total ? prev.rank : i + 1;
  });
  const counts = new Map<number, number>();
  for (const r of ranked) counts.set(r.rank!, (counts.get(r.rank!) ?? 0) + 1);
  for (const r of ranked) r.tied = counts.get(r.rank!)! > 1;

  res.json({
    label: 'Decision support only. AI scores are proposals; the recruiter makes every final decision.',
    results,
  });
});

// POST /jobs/:id/reveal-names -> names and emails for this job's candidates. Recorded in the audit log, so a
// blind review that was un-blinded is visible later.
resultsRouter.post('/jobs/:id/reveal-names', async (req, res) => {
  const rid = recruiterId(req);
  const job = await getOwnedJob(rid, idParam(req.params.id));
  const { rows } = await pool.query(
    `SELECT i.id AS invite_id, c.name, c.email
       FROM invites i JOIN assessments a ON a.id = i.assessment_id JOIN candidates c ON c.id = i.candidate_id
      WHERE a.job_id = $1`,
    [job.id],
  );
  await recordEvent(pool, { jobId: job.id, actorId: rid, action: 'names_revealed', after: { candidates: rows.length } });
  res.json(Object.fromEntries(rows.map((r) => [r.invite_id, { name: r.name, email: r.email }])));
});

const overrideBody = z.object({
  score: z.number().int().min(1).max(5),
  reason: z.string().trim().min(5, 'A reason (at least 5 characters) is required').max(2000),
});

resultsRouter.patch('/criterion-scores/:id/override', async (req, res) => {
  const { score, reason } = overrideBody.parse(req.body);
  const rid = recruiterId(req);
  const row = await withTransaction(async (db) => {
    // Lock the row and read the value BEFORE the change, for the audit trail.
    const prev = await db.query(
      `SELECT cs.id, cs.name, cs.ai_score, cs.override_score, cs.override_reason, j.id AS job_id, i.id AS invite_id
         FROM criterion_scores cs
         JOIN evaluations e ON e.id = cs.evaluation_id
         JOIN submissions s ON s.id = e.submission_id
         JOIN invites i ON i.id = s.invite_id
         JOIN assessments a ON a.id = i.assessment_id
         JOIN jobs j ON j.id = a.job_id
        WHERE cs.id = $1 AND j.recruiter_id = $2
        FOR UPDATE OF cs`,
      [idParam(req.params.id), rid],
    );
    const old = prev.rows[0];
    if (!old) throw notFound();
    const { rows } = await db.query(
      `UPDATE criterion_scores SET override_score = $2, override_reason = $3, overridden_at = now()
        WHERE id = $1
        RETURNING id, name, ai_score, override_score, override_reason, overridden_at`,
      [old.id, score, reason],
    );
    await recordEvent(db, {
      jobId: old.job_id, inviteId: old.invite_id, actorId: rid, action: 'score_override',
      subjectId: old.id, subjectName: old.name,
      before: { ai_score: old.ai_score, override_score: old.override_score, override_reason: old.override_reason },
      after: { override_score: score },
      reason,
    });
    return rows[0];
  });
  res.json(row);
});

// DELETE /criterion-scores/:id/override -> undo an override (back to the AI's proposal). Needs a reason and is
// audited like the override itself, so the history shows both. (Before, a mistaken override could not be undone.)
const clearOverrideBody = z.object({
  reason: z.string().trim().min(5, 'A reason (at least 5 characters) is required').max(2000),
});

resultsRouter.delete('/criterion-scores/:id/override', async (req, res) => {
  const { reason } = clearOverrideBody.parse(req.body ?? {});
  const rid = recruiterId(req);
  const row = await withTransaction(async (db) => {
    const prev = await db.query(
      `SELECT cs.id, cs.name, cs.ai_score, cs.override_score, cs.override_reason, j.id AS job_id, i.id AS invite_id
         FROM criterion_scores cs
         JOIN evaluations e ON e.id = cs.evaluation_id
         JOIN submissions s ON s.id = e.submission_id
         JOIN invites i ON i.id = s.invite_id
         JOIN assessments a ON a.id = i.assessment_id
         JOIN jobs j ON j.id = a.job_id
        WHERE cs.id = $1 AND j.recruiter_id = $2
        FOR UPDATE OF cs`,
      [idParam(req.params.id), rid],
    );
    const old = prev.rows[0];
    if (!old) throw notFound();
    if (old.override_score === null) throw new HttpError(409, 'This score has no override to undo');
    const { rows } = await db.query(
      `UPDATE criterion_scores SET override_score = NULL, override_reason = NULL, overridden_at = NULL
        WHERE id = $1
        RETURNING id, name, ai_score, override_score, override_reason, overridden_at`,
      [old.id],
    );
    await recordEvent(db, {
      jobId: old.job_id, inviteId: old.invite_id, actorId: rid, action: 'score_override',
      subjectId: old.id, subjectName: old.name,
      before: { ai_score: old.ai_score, override_score: old.override_score, override_reason: old.override_reason },
      after: { override_score: null },
      reason,
    });
    return rows[0];
  });
  res.json(row);
});

// GET /jobs/:id/audit[?invite_id=] -> the append-only history of human actions for a job (or one candidate).
resultsRouter.get('/jobs/:id/audit', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  const inviteId = req.query.invite_id === undefined ? null : idParam(req.query.invite_id);
  const { rows } = await pool.query(
    `SELECT ev.id, ev.action, ev.invite_id, ev.subject_id, ev.subject_name, ev.before_value, ev.after_value,
            ev.reason, ev.created_at, r.email AS actor_email
       FROM audit_events ev LEFT JOIN recruiters r ON r.id = ev.actor_id
      WHERE ev.job_id = $1 AND ($2::uuid IS NULL OR ev.invite_id = $2)
      ORDER BY ev.created_at, ev.id`,
    [job.id, inviteId],
  );
  res.json(rows);
});

// Retry an evaluation that FAILED (e.g. provider outage). It goes back on the queue; the response does not wait.
// Completed and in-progress evaluations are never touched.
resultsRouter.post('/submissions/:id/evaluate', async (req, res) => {
  const rid = recruiterId(req);
  const sub = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT s.id, e.status, i.id AS invite_id, j.id AS job_id
         FROM submissions s
         JOIN invites i ON i.id = s.invite_id
         JOIN assessments a ON a.id = i.assessment_id
         JOIN jobs j ON j.id = a.job_id
         LEFT JOIN evaluations e ON e.submission_id = s.id
        WHERE s.id = $1 AND j.recruiter_id = $2`,
      [idParam(req.params.id), rid],
    );
    if (!rows[0]) throw notFound();
    if (!(await requeueFailed(rows[0].id, db))) {
      const why: Record<string, string> = {
        completed: 'Evaluation already completed',
        pending: 'Evaluation is already queued',
        running: 'Evaluation is already in progress',
      };
      throw new HttpError(409, why[rows[0].status] ?? 'Evaluation is being set up; it will start within a minute');
    }
    await recordEvent(db, { jobId: rows[0].job_id, inviteId: rows[0].invite_id, actorId: rid, action: 'evaluation_retried' });
    return rows[0];
  });
  kickEvaluation(sub.id);
  res.status(202).json({ status: 'pending' });
});
