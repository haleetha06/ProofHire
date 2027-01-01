// The only thing the rest of the app knows about LLMs. Swap providers without touching business logic.
export type LlmPurpose = 'generate_assessment' | 'evaluate_submission';

export interface LlmRequest {
  purpose: LlmPurpose;
  /** Must not change between requests of the same kind (no ids, nonces or dates), so it can be cached. */
  system: string;
  /**
   * Optional start of the user message that is identical for many requests (e.g. one job's task and rubric,
   * shared by every candidate). Providers that support prompt caching cache everything up to here.
   */
  stablePrefix?: string;
  /** The part that changes per request (e.g. one candidate's answer). */
  user: string;
  /**
   * JSON Schema the reply must match (structured outputs). Only the subset the API accepts: no min/max/length
   * constraints, additionalProperties: false on every object. Callers still validate the reply with zod.
   */
  schema?: Record<string, unknown>;
}

/** The full user message as the model sees it. */
export const userText = (req: LlmRequest) => (req.stablePrefix ?? '') + req.user;

export interface LlmProvider {
  /** Stored alongside every AI output so results are traceable. */
  readonly model: string;
  /**
   * Returns the raw text the model produced, or the text plus the model that actually answered (the API can fall
   * back to another model, so it may differ from `model`). May throw on network/API errors.
   */
  complete(req: LlmRequest): Promise<string | LlmReply>;
}

export type LlmReply = { text: string; servedModel: string };

/** Extra facts about a call that aren't part of its parsed result. */
export type LlmCallMeta = { servedModel?: string };

/** The model returned something we could not parse/validate, even after a retry. */
export class LlmOutputError extends Error {}

/**
 * True for provider errors that will likely succeed later: rate limited (429), overloaded (529), or temporarily
 * unavailable (502/503/504). Works with the Anthropic SDK's APIError (it carries an HTTP `status`).
 */
export function isTransientProviderError(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && [429, 502, 503, 504, 529].includes(status);
}
