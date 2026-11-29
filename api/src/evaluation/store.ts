// Glue between the evaluation module and the database.
// Loads ONLY task + rubric + answer (the candidates table is never joined), evaluates, and stores the result.
// LLM failures are stored as status='failed' so nothing is lost and the recruiter can retry.
import { pool, withTransaction } from '../db/pool';
import { getLlm } from '../llm';
import { LlmOutputError } from '../llm/types';
import { evaluate } from './evaluator';
import { EVALUATION_PROMPT_VERSION } from './prompt';
import { EvaluationInput } from './types';

export async function evaluateAndStore(submissionId: string): Promise<'completed' | 'failed'> {
  const { rows } = await pool.query(
    `SELECT s.answer_text, a.task_title, a.instructions, a.rubric
       FROM submissions s
       JOIN invites i ON i.id = s.invite_id
       JOIN assessments a ON a.id = i.assessment_id
      WHERE s.id = $1`,
    [submissionId],
  );
  if (!rows[0]) throw new Error(`submission ${submissionId} not found`);

  const input: EvaluationInput = {
    task: { title: rows[0].task_title, instructions: rows[0].instructions },
    rubric: rows[0].rubric,
    answer: rows[0].answer_text,
  };

  const llm = getLlm();
  try {
    const result = await evaluate(llm, input);
    await withTransaction(async (db) => {
      await db.query('DELETE FROM evaluations WHERE submission_id = $1', [submissionId]); // replaces a failed attempt
      const ev = await db.query(
        `INSERT INTO evaluations (submission_id, status, model, prompt_version, ai_total, injection_suspected)
         VALUES ($1, 'completed', $2, $3, $4, $5) RETURNING id`,
        [submissionId, result.model, result.promptVersion, result.total, result.injectionSuspected],
      );
      for (const c of result.criteria) {
        await db.query(
          `INSERT INTO criterion_scores (evaluation_id, name, weight, ai_score, evidence, reason, status, review_note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [ev.rows[0].id, c.name, c.weight, c.aiScore, JSON.stringify(c.evidence), c.reason, c.status, c.reviewNote],
        );
      }
    });
    return 'completed';
  } catch (err) {
    const message =
      err instanceof LlmOutputError ? err.message : 'AI provider error. The recruiter can retry the evaluation.';
    console.error(`Evaluation failed for submission ${submissionId}:`, (err as Error).message);
    await withTransaction(async (db) => {
      await db.query('DELETE FROM evaluations WHERE submission_id = $1', [submissionId]);
      await db.query(
        `INSERT INTO evaluations (submission_id, status, model, prompt_version, error)
         VALUES ($1, 'failed', $2, $3, $4)`,
        [submissionId, llm.model, EVALUATION_PROMPT_VERSION, message.slice(0, 1000)],
      );
    });
    return 'failed';
  }
}
