// Recruiter review: ranked results (decision support), per-criterion overrides, evaluation retry.
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { HttpError, notFound } from '../errors';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';
import { weightedTotal } from '../evaluation/verify';
import { evaluateAndStore } from '../evaluation/store';

export const resultsRouter = Router();

resultsRouter.get('/jobs/:id/results', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));

  const { rows: subs } = await pool.query(
    `SELECT i.id AS invite_id, c.name, c.email, i.final_status, i.decided_at,
            s.id AS submission_id, s.answer_text, s.submitted_at,
            e.id AS evaluation_id, e.status AS evaluation_status, e.model, e.prompt_version,
            e.ai_total, e.injection_suspected, e.error
       FROM invites i
       JOIN assessments a ON a.id = i.assessment_id
       JOIN candidates c ON c.id = i.candidate_id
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
        // Score used for the adjusted total: recruiter override wins; needs_review counts only if overridden.
        effective_score: c.override_score ?? (c.status === 'ok' ? c.ai_score : null),
      }));
    return {
      invite_id: s.invite_id,
      candidate: { name: s.name, email: s.email },
      submission: { id: s.submission_id, answer_text: s.answer_text, submitted_at: s.submitted_at },
      evaluation: s.evaluation_id
        ? {
            status: s.evaluation_status,
            model: s.model,
            prompt_version: s.prompt_version,
            ai_total: s.ai_total === null ? null : Number(s.ai_total),
            adjusted_total: weightedTotal(criteria.map((c) => ({ weight: c.weight, score: c.effective_score }))),
            injection_suspected: s.injection_suspected,
            needs_review_count: criteria.filter((c) => c.status === 'needs_review' && c.override_score === null).length,
            error: s.error,
          }
        : null,
      criteria,
      final_status: s.final_status,
      decided_at: s.decided_at,
    };
  });

  // Rank by the AI-proposed score (decision support only). Unscored submissions go last.
  results.sort((a, b) => (b.evaluation?.ai_total ?? -1) - (a.evaluation?.ai_total ?? -1));

  res.json({
    label: 'Decision support only. AI scores are proposals; the recruiter makes every final decision.',
    results,
  });
});

const overrideBody = z.object({
  score: z.number().int().min(1).max(5),
  reason: z.string().trim().min(5, 'A reason (at least 5 characters) is required').max(2000),
});

resultsRouter.patch('/criterion-scores/:id/override', async (req, res) => {
  const { score, reason } = overrideBody.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE criterion_scores cs
        SET override_score = $3, override_reason = $4, overridden_at = now()
       FROM evaluations e, submissions s, invites i, assessments a, jobs j
      WHERE cs.id = $1 AND e.id = cs.evaluation_id AND s.id = e.submission_id AND i.id = s.invite_id
        AND a.id = i.assessment_id AND j.id = a.job_id AND j.recruiter_id = $2
      RETURNING cs.id, cs.name, cs.ai_score, cs.override_score, cs.override_reason, cs.overridden_at`,
    [idParam(req.params.id), recruiterId(req), score, reason],
  );
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
});

// Retry an evaluation that FAILED (e.g. provider outage). Completed evaluations are never overwritten.
resultsRouter.post('/submissions/:id/evaluate', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.id, e.status
       FROM submissions s
       JOIN invites i ON i.id = s.invite_id
       JOIN assessments a ON a.id = i.assessment_id
       JOIN jobs j ON j.id = a.job_id
       LEFT JOIN evaluations e ON e.submission_id = s.id
      WHERE s.id = $1 AND j.recruiter_id = $2`,
    [idParam(req.params.id), recruiterId(req)],
  );
  if (!rows[0]) throw notFound();
  if (rows[0].status === 'completed') throw new HttpError(409, 'Evaluation already completed');
  const status = await evaluateAndStore(rows[0].id);
  res.json({ status });
});
