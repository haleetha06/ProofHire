// The only thing the rest of the app knows about LLMs. Swap providers without touching business logic.
export type LlmPurpose = 'generate_assessment' | 'evaluate_submission';

export interface LlmRequest {
  purpose: LlmPurpose;
  system: string;
  user: string;
}

export interface LlmProvider {
  /** Stored alongside every AI output so results are traceable. */
  readonly model: string;
  /** Returns the raw text the model produced. May throw on network/API errors. */
  complete(req: LlmRequest): Promise<string>;
}

/** The model returned something we could not parse/validate, even after a retry. */
export class LlmOutputError extends Error {}
