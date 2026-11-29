// Real provider: Anthropic Claude via the official SDK. Key comes from ANTHROPIC_API_KEY (never hard-coded).
import Anthropic from '@anthropic-ai/sdk';
import { LlmProvider, LlmRequest } from './types';

export class AnthropicProvider implements LlmProvider {
  private client: Anthropic;

  constructor(apiKey: string, readonly model: string) {
    this.client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 2 });
  }

  async complete(req: LlmRequest): Promise<string> {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      // If a safety classifier declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
    });
    if (response.stop_reason === 'refusal') throw new Error('LLM declined the request');
    return response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
  }
}
