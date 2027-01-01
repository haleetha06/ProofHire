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

/** HTTP statuses that mean "try again later": timeout, rate limited, server error, bad gateway, unavailable, overloaded. */
const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);
/** Network failures (Node and undici codes): the request never got a real answer. */
const NETWORK_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH',
  'EHOSTUNREACH', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
]);

/**
 * True for provider errors that will likely succeed later, so the evaluation is re-queued instead of failed:
 * a timeout, a rate limit, a 5xx or an overload, or a network failure (connection reset or refused, DNS hiccup,
 * request timeout). Works with the Anthropic SDK's errors (APIError has an HTTP `status`; APIConnectionError and
 * APIConnectionTimeoutError have none) and with plain Node network errors. (Before, only 429/502/503/504/529
 * counted, so a plain 500 or a dropped connection failed the evaluation until a recruiter pressed Retry.)
 */
export function isTransientProviderError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; name?: unknown; code?: unknown; cause?: unknown };
  if (typeof e.status === 'number') return TRANSIENT_STATUS.has(e.status);
  const name = typeof e.name === 'string' ? e.name : '';
  const ctor = (err as object).constructor?.name ?? '';
  if (['APIConnectionError', 'APIConnectionTimeoutError', 'TimeoutError'].some((n) => n === name || n === ctor)) return true;
  // Walk the cause chain (fetch wraps the socket error: TypeError("fetch failed") with cause.code = ECONNRESET).
  for (let c: unknown = err, depth = 0; c && typeof c === 'object' && depth < 5; c = (c as { cause?: unknown }).cause, depth++) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
  }
  return false;
}
