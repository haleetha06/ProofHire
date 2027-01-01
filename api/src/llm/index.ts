// Chooses the provider: real Anthropic if a key is configured, otherwise the deterministic mock.
// Tests can inject their own provider (e.g. one that returns malformed JSON).
import { config } from '../config';
import { AnthropicProvider } from './anthropic';
import { MockProvider } from './mock';
import { LlmProvider } from './types';

let override: LlmProvider | null = null;
let defaultProvider: LlmProvider | null = null;

export function getLlm(): LlmProvider {
  if (override) return override;
  if (!defaultProvider) {
    defaultProvider = config.anthropicApiKey
      ? new AnthropicProvider(config.anthropicApiKey, config.llmModel, config.llmEffort)
      : new MockProvider();
  }
  return defaultProvider;
}

/** For tests only. Pass null to restore the default. */
export function setLlmForTests(provider: LlmProvider | null) {
  override = provider;
}
