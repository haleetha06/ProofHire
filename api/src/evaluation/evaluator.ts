// The evaluation pipeline: prompt -> LLM -> zod -> clamp -> evidence check -> injection check -> weighted total.
import { z } from 'zod';
import { callJson } from '../llm/json';
import { LlmProvider } from '../llm/types';
import { buildEvaluationPrompt, EVALUATION_PROMPT_VERSION } from './prompt';
import { clampScore, looksLikeInjection, scoredWeight, unverifiedQuotes, weightedTotal } from './verify';
import { CriterionResult, EvaluationInput, EvaluationResult } from './types';

// What we accept from the model. Score is any number on purpose: we clamp it ourselves.
const llmOutputSchema = z.object({
  // Model-side detector: catches paraphrased attempts the regex list misses. Optional so older/other models still parse.
  grader_manipulation: z.boolean().optional().default(false),
  criteria: z
    .array(
      z.object({
        name: z.string(),
        score: z.number(),
        evidence: z.array(z.string()).max(10).default([]),
        reason: z.string().max(2000).default(''),
      }),
    )
    .min(1),
});

export async function evaluate(llm: LlmProvider, input: EvaluationInput): Promise<EvaluationResult> {
  const { system, stablePrefix, user, schema } = buildEvaluationPrompt(input);
  const meta: { servedModel?: string } = {};
  const output = await callJson(llm, { purpose: 'evaluate_submission', system, stablePrefix, user, schema }, llmOutputSchema, meta);

  const injectionSuspected = looksLikeInjection(input.answer) || output.grader_manipulation;
  const byName = new Map(output.criteria.map((c) => [c.name.trim().toLowerCase(), c]));

  // Iterate over OUR rubric (not the model's list), so the model cannot add or drop criteria.
  const criteria: CriterionResult[] = input.rubric.map((rc) => {
    const m = byName.get(rc.name.trim().toLowerCase());
    if (!m) {
      return { name: rc.name, weight: rc.weight, aiScore: null, evidence: [], reason: '',
               status: 'needs_review', reviewNote: 'The AI did not score this criterion.' };
    }
    const evidence = m.evidence.map((q) => q.trim()).filter(Boolean).slice(0, 5);
    const aiScore = clampScore(m.score);
    const notes: string[] = [];
    // The prompt says "no relevant content -> score 1, empty evidence": absence can't be quoted, so that is
    // accepted. Any HIGHER score must be backed by evidence. (Before, every weak answer landed in human review.)
    if (evidence.length === 0 && aiScore > 1) notes.push('A score above 1 was given without evidence quotes.');
    const bad = unverifiedQuotes(input.answer, evidence);
    if (bad.length) notes.push(`${bad.length} evidence quote(s) could not be found in the answer (or are under 3 words).`);
    if (evidence.some(looksLikeInjection)) notes.push('Evidence quotes instruction-like text.');
    if (injectionSuspected) notes.push('Answer contains text that looks like instructions to the AI grader.');

    return {
      name: rc.name,
      weight: rc.weight,
      aiScore,
      evidence,
      reason: m.reason.slice(0, 1000),
      status: notes.length ? 'needs_review' : 'ok',
      reviewNote: notes.length ? notes.join(' ') : null,
    };
  });

  // needs_review criteria have no usable AI score, so the AI total is only proposed when EVERY criterion is ok.
  // (A total over a subset is not comparable with other candidates' totals.)
  const okScores = criteria.map((c) => ({ weight: c.weight, score: c.status === 'ok' ? c.aiScore : null }));
  const total = weightedTotal(okScores);

  return {
    model: meta.servedModel ?? llm.model,
    promptVersion: EVALUATION_PROMPT_VERSION,
    criteria,
    total,
    scoredWeight: scoredWeight(okScores),
    injectionSuspected,
  };
}
