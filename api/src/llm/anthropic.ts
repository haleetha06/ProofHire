// Real provider: Anthropic Claude via the official SDK. Key comes from ANTHROPIC_API_KEY (never hard-coded).
import Anthropic from '@anthropic-ai/sdk';
import { LlmProvider, LlmReply, LlmRequest } from './types';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Token usage of the most recent call, for logs and for checking that caching works. */
export type LlmUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export class AnthropicProvider implements LlmProvider {
  private client: Anthropic;
  lastUsage: LlmUsage | null = null;

  constructor(apiKey: string, readonly model: string, private effort: Effort = 'high') {
    this.client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 2 });
  }

  async complete(req: LlmRequest): Promise<LlmReply> {
    // Cache breakpoint 1: the system prompt (same for every request of this purpose).
    // Cache breakpoint 2: the stable prefix of the user message (e.g. one job's task + rubric, shared by every
    // candidate). Only the candidate's answer after it is new input on later calls. Prefixes under the model's
    // minimum (512 tokens on Opus 5.5) silently don't cache; nothing breaks.
    const content: Anthropic.Beta.BetaTextBlockParam[] = [];
    if (req.stablePrefix) content.push({ type: 'text', text: req.stablePrefix, cache_control: { type: 'ephemeral' } });
    content.push({ type: 'text', text: req.user });

    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      // If a safety classifier declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // Grading and rubric design are judgement-heavy; Opus 5.5 defaults to 'medium', so set it explicitly.
      output_config: {
        effort: this.effort,
        // Structured outputs: the reply is constrained to this JSON Schema (zod still validates it afterwards).
        ...(req.schema ? { format: { type: 'json_schema' as const, schema: req.schema } } : {}),
      },
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content }],
    });

    const u = response.usage;
    this.lastUsage = {
      input: u.input_tokens,
      output: u.output_tokens,
      cacheRead: u.cache_read_input_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
    };
    if (process.env.LLM_LOG_USAGE === '1') console.log(`[llm] ${req.purpose}`, JSON.stringify(this.lastUsage));

    if (response.stop_reason === 'refusal') throw new Error('LLM declined the request');
    // A reply cut off by max_tokens is incomplete JSON; callJson treats it as invalid output and retries once.
    const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    // response.model is the model that answered: with fallbacks enabled it can differ from the one requested.
    return { text, servedModel: response.model ?? this.model };
  }
}
