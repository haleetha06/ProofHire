// Public interface of the evaluation module.
// NOTE: EvaluationInput deliberately has NO candidate identity fields (name, email, ids).
import type { Criterion } from '../assessment/schema';

export interface EvaluationInput {
  task: { title: string; instructions: string };
  rubric: Criterion[];
  answer: string; // the ONLY candidate-provided data the evaluator ever sees
}

export interface CriterionResult {
  name: string;
  weight: number;
  aiScore: number | null; // clamped to 1-5; null if the model did not score it
  evidence: string[];
  reason: string;
  status: 'ok' | 'needs_review';
  reviewNote: string | null; // why it needs human review
}

export interface EvaluationResult {
  model: string;
  promptVersion: string;
  criteria: CriterionResult[];
  total: number | null; // weighted 1-5 over 'ok' criteria only; null if none are ok
  injectionSuspected: boolean;
}
