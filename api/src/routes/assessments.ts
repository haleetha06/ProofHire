// Assessment lifecycle for a job: generate (AI draft) -> edit -> approve (read-only afterwards).
import { Router } from 'express';
import { pool, withTransaction } from '../db/pool';
import { recordEvent } from '../audit';
import { HttpError, notFound } from '../errors';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';
import { getLlm } from '../llm';
import { LlmOutputError } from '../llm/types';
import { generateAssessment, ASSESSMENT_PROMPT_VERSION } from '../assessment/generate';
import { assessmentSchema } from '../assessment/schema';

export const assessmentsRouter = Router();

/** DB row -> API shape. */
export function toAssessmentDto(row: any) {
  return {
    id: row.id,
    job_id: row.job_id,
    status: row.status,
    skills: row.skills,
    task: { title: row.task_title, instructions: row.instructions, time_limit_minutes: row.time_limit_minutes },
    rubric: row.rubric,
    model: row.model,
    prompt_version: row.prompt_version,
    approved_at: row.approved_at,
    updated_at: row.updated_at,
  };
}

assessmentsRouter.post('/:id/assessment/generate', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  const existing = await pool.query('SELECT status FROM assessments WHERE job_id = $1', [job.id]);
  if (existing.rows[0]?.status === 'approved') throw new HttpError(409, 'Assessment is approved and read-only');
  // Replacing a saved draft must be asked for explicitly. A page that failed to load the draft (and so offered
  // "Generate") used to overwrite the recruiter's edits without a word.
  if (existing.rows[0] && req.body?.replace !== true) {
    throw new HttpError(409, 'This job already has a draft assessment. Reload the page to see it.');
  }

  const llm = getLlm();
  let draft;
  const meta: { servedModel?: string } = {};
  try {
    draft = await generateAssessment(llm, job, meta);
  } catch (err) {
    // The recruiter gets a plain sentence; the technical detail (which field the AI got wrong, the provider's
    // error) goes to the server log only.
    const bad = err instanceof LlmOutputError;
    console.error(`AI generation failed for job ${job.id} (${bad ? 'unusable output' : 'provider error'}):`, (err as Error).message);
    throw new HttpError(502, bad
      ? "The AI couldn't produce a usable draft this time. Please try Generate again."
      : "The AI service isn't responding right now. Please try again in a minute.");
  }

  // Upsert the draft. The WHERE clause guarantees we never overwrite an approved assessment.
  const { rows } = await pool.query(
    `INSERT INTO assessments (job_id, skills, task_title, instructions, time_limit_minutes, rubric, model, prompt_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (job_id) DO UPDATE SET
       skills = EXCLUDED.skills, task_title = EXCLUDED.task_title, instructions = EXCLUDED.instructions,
       time_limit_minutes = EXCLUDED.time_limit_minutes, rubric = EXCLUDED.rubric,
       model = EXCLUDED.model, prompt_version = EXCLUDED.prompt_version, updated_at = now()
     WHERE assessments.status = 'draft'
     RETURNING *`,
    [job.id, JSON.stringify(draft.skills), draft.task.title, draft.task.instructions,
     draft.task.time_limit_minutes, JSON.stringify(draft.rubric), meta.servedModel ?? llm.model, ASSESSMENT_PROMPT_VERSION],
  );
  if (!rows[0]) throw new HttpError(409, 'Assessment is approved and read-only');
  res.status(201).json(toAssessmentDto(rows[0]));
});

assessmentsRouter.get('/:id/assessment', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  const { rows } = await pool.query('SELECT * FROM assessments WHERE job_id = $1', [job.id]);
  if (!rows[0]) throw notFound();
  res.json(toAssessmentDto(rows[0]));
});

assessmentsRouter.put('/:id/assessment', async (req, res) => {
  const job = await getOwnedJob(recruiterId(req), idParam(req.params.id));
  const body = assessmentSchema.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE assessments SET skills = $2, task_title = $3, instructions = $4, time_limit_minutes = $5,
            rubric = $6, updated_at = now()
      WHERE job_id = $1 AND status = 'draft' RETURNING *`,
    [job.id, JSON.stringify(body.skills), body.task.title, body.task.instructions,
     body.task.time_limit_minutes, JSON.stringify(body.rubric)],
  );
  if (!rows[0]) await throwWhyNotDraft(job.id);
  res.json(toAssessmentDto(rows[0]));
});

assessmentsRouter.post('/:id/assessment/approve', async (req, res) => {
  const rid = recruiterId(req);
  const job = await getOwnedJob(rid, idParam(req.params.id));
  const approved = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE assessments SET status = 'approved', approved_at = now(), updated_at = now()
        WHERE job_id = $1 AND status = 'draft' RETURNING *`,
      [job.id],
    );
    if (rows[0]) {
      // The exact rubric that will be used, frozen in the audit trail.
      await recordEvent(db, {
        jobId: job.id, actorId: rid, action: 'assessment_approved',
        after: { task_title: rows[0].task_title, time_limit_minutes: rows[0].time_limit_minutes, rubric: rows[0].rubric },
      });
    }
    return rows[0];
  });
  if (!approved) await throwWhyNotDraft(job.id);
  res.json(toAssessmentDto(approved));
});

async function throwWhyNotDraft(jobId: string): Promise<never> {
  const { rows } = await pool.query('SELECT status FROM assessments WHERE job_id = $1', [jobId]);
  if (!rows[0]) throw notFound();
  throw new HttpError(409, 'Assessment is approved and read-only');
}
