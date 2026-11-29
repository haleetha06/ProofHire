// The evaluation pipeline: prompt -> LLM -> zod -> clamp -> evidence check -> injection check -> weighted total.
import { z } from 'zod';
import { callJson } from '../llm/json';
import { LlmProvider } from '../llm/types';
import { buildEvaluationPrompt, EVALUATION_PROMPT_VERSION } from './prompt';
import { clampScore, looksLikeInjection, unverifiedQuotes, weightedTotal } from './verify';
import { CriterionResult, EvaluationInput, EvaluationResult } from './types';

// What we accept from the model. Score is any number on purpose: we clamp it ourselves.
const llmOutputSchema = z.object({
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
  const { system, user } = buildEvaluationPrompt(input);
  const output = await callJson(llm, { purpose: 'evaluate_submission', system, user }, llmOutputSchema);

  const injectionSuspected = looksLikeInjection(input.answer);
  const byName = new Map(output.criteria.map((c) => [c.name.trim().toLowerCase(), c]));

  // Iterate over OUR rubric (not the model's list), so the model cannot add or drop criteria.
  const criteria: CriterionResult[] = input.rubric.map((rc) => {
    const m = byName.get(rc.name.trim().toLowerCase());
    if (!m) {
      return { name: rc.name, weight: rc.weight, aiScore: null, evidence: [], reason: '',
               status: 'needs_review', reviewNote: 'The AI did not score this criterion.' };
    }
    const evidence = m.evidence.map((q) => q.trim()).filter(Boolean).slice(0, 5);
    const notes: string[] = [];
    if (evidence.length === 0) notes.push('No evidence quotes were provided.');
    const bad = unverifiedQuotes(input.answer, evidence);
    if (bad.length) notes.push(`${bad.length} evidence quote(s) are not exact text from the answer.`);
    if (evidence.some(looksLikeInjection)) notes.push('Evidence quotes instruction-like text.');
    if (injectionSuspected) notes.push('Answer contains text that looks like instructions to the AI grader.');

    return {
      name: rc.name,
      weight: rc.weight,
      aiScore: clampScore(m.score),
      evidence,
      reason: m.reason.slice(0, 1000),
      status: notes.length ? 'needs_review' : 'ok',
      reviewNote: notes.length ? notes.join(' ') : null,
    };
  });

  // needs_review criteria are EXCLUDED from the AI total.
  const total = weightedTotal(
    criteria.map((c) => ({ weight: c.weight, score: c.status === 'ok' ? c.aiScore : null })),
  );

  return { model: llm.model, promptVersion: EVALUATION_PROMPT_VERSION, criteria, total, injectionSuspected };
}
