// The shape of what we send to Claude: cacheable prefixes, structured-output schemas, effort, fallbacks.
// Uses a fake SDK client, so no API key or network is needed.
import { buildEvaluationPrompt, evaluationJsonSchema } from '../src/evaluation/prompt';
import { ASSESSMENT_JSON_SCHEMA } from '../src/assessment/generate';
import { AnthropicProvider } from '../src/llm/anthropic';
import { MockProvider } from '../src/llm/mock';
import { assessmentSchema } from '../src/assessment/schema';
import { userText } from '../src/llm/types';

const input = (answer: string) => ({
  task: { title: 'Design a cache', instructions: 'Explain how you would add caching to a slow API.' },
  rubric: [
    { name: 'Technical approach', weight: 50, anchors: { '1': 'a', '2': 'b', '3': 'c', '4': 'd', '5': 'e' } },
    { name: 'Testing', weight: 50, anchors: { '1': 'a', '2': 'b', '3': 'c', '4': 'd', '5': 'e' } },
  ],
  answer,
});

/** Keywords the structured-outputs API rejects (the SDK docs list them). */
const UNSUPPORTED = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern'];
function assertApiCompatible(schema: unknown, path = '$'): void {
  if (!schema || typeof schema !== 'object') return;
  const s = schema as Record<string, unknown>;
  for (const k of UNSUPPORTED) expect([path, k, s[k]]).toEqual([path, k, undefined]);
  if (s.type === 'object') expect([path, s.additionalProperties]).toEqual([path, false]);
  for (const [k, v] of Object.entries(s)) {
    if (k === 'properties') for (const [pk, pv] of Object.entries(v as object)) assertApiCompatible(pv, `${path}.${pk}`);
    else if (k === 'items') assertApiCompatible(v, `${path}[]`);
  }
}

describe('evaluation prompt is laid out for prompt caching', () => {
  it('system prompt and task/rubric prefix are byte-identical across candidates; only the answer part differs', () => {
    const a = buildEvaluationPrompt(input('Candidate A answer about caching with Redis.'));
    const b = buildEvaluationPrompt(input('Candidate B wrote something else entirely.'));
    expect(a.system).toBe(b.system);
    expect(a.stablePrefix).toBe(b.stablePrefix);
    expect(a.stablePrefix).toContain('<rubric>');
    expect(a.stablePrefix).not.toContain('Candidate A');
    expect(a.user).not.toBe(b.user);
  });

  it('the random markers are only in the per-request part (v2 put them in the system prompt, defeating the cache)', () => {
    const p = buildEvaluationPrompt(input('hello world answer'));
    const nonce = p.user.match(/<<<ANSWER_(\w+)_START>>>/)![1];
    expect(p.system).not.toContain(nonce);
    expect(p.stablePrefix).not.toContain(nonce);
    expect(p.user).toContain(`This request's markers are <<<ANSWER_${nonce}_START>>> and <<<ANSWER_${nonce}_END>>>`);
  });
});

describe('structured-output schemas', () => {
  it('only use JSON Schema features the API accepts', () => {
    assertApiCompatible(evaluationJsonSchema(['A', 'B']));
    assertApiCompatible(ASSESSMENT_JSON_SCHEMA);
  });

  it('limit criterion names to this rubric and scores to 1-5', () => {
    const s = evaluationJsonSchema(['Technical approach', 'Testing']) as any;
    const item = s.properties.criteria.items.properties;
    expect(item.name.enum).toEqual(['Technical approach', 'Testing']);
    expect(item.score.enum).toEqual([1, 2, 3, 4, 5]);
  });

  it('the mock output satisfies both the JSON schema shape and zod (assessment)', async () => {
    const raw = await new MockProvider().complete({ purpose: 'generate_assessment', system: '', user: '<job_title>X</job_title>' });
    expect(assessmentSchema.safeParse(JSON.parse(raw)).success).toBe(true);
  });
});

describe('AnthropicProvider request', () => {
  function withFakeClient(usage: Record<string, number>) {
    const provider = new AnthropicProvider('test-key', 'claude-opus-5-5', 'high');
    const sent: any[] = [];
    (provider as any).client = {
      beta: { messages: { create: async (params: unknown) => {
        sent.push(params);
        return { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"ok":true}' }] };
      } } },
    };
    return { provider, sent };
  }

  it('marks the system prompt and the stable prefix as cacheable, and sends schema, effort and fallbacks', async () => {
    const { provider, sent } = withFakeClient({ input_tokens: 40, output_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 });
    const p = buildEvaluationPrompt(input('an answer of several words here'));
    const out = await provider.complete({ purpose: 'evaluate_submission', ...p });

    expect(out).toEqual({ text: '{"ok":true}', servedModel: 'claude-opus-5-5' });
    const req = sent[0];
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.system).toEqual([{ type: 'text', text: p.system, cache_control: { type: 'ephemeral' } }]);
    expect(req.messages[0].content).toEqual([
      { type: 'text', text: p.stablePrefix, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: p.user },
    ]);
    expect(req.output_config).toEqual({ effort: 'high', format: { type: 'json_schema', schema: p.schema } });
    expect(req.fallbacks).toBe('default');
    expect(req.betas).toContain('server-side-fallback-2026-07-01');
    expect(req.thinking).toBeUndefined(); // Opus 5.5: thinking is always on; sending 'disabled' would 400
    expect(provider.lastUsage).toEqual({ input: 40, output: 10, cacheRead: 900, cacheWrite: 0 });
  });

  it('without a stable prefix or schema, sends one text block and no format', async () => {
    const { provider, sent } = withFakeClient({ input_tokens: 1, output_tokens: 1 });
    await provider.complete({ purpose: 'generate_assessment', system: 'sys', user: 'hi' });
    expect(sent[0].messages[0].content).toEqual([{ type: 'text', text: 'hi' }]);
    expect(sent[0].output_config).toEqual({ effort: 'high' });
    expect(provider.lastUsage).toMatchObject({ cacheRead: 0, cacheWrite: 0 });
  });

  it('turns a refusal into an error instead of parsing it', async () => {
    const provider = new AnthropicProvider('k', 'claude-opus-5-5');
    (provider as any).client = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', usage: { input_tokens: 0, output_tokens: 0 }, content: [] }) } } };
    await expect(provider.complete({ purpose: 'generate_assessment', system: 's', user: 'u' })).rejects.toThrow(/declined/);
  });

  it('userText joins prefix and per-request part exactly as the model receives them', () => {
    const p = buildEvaluationPrompt(input('x y z'));
    expect(userText({ purpose: 'evaluate_submission', ...p })).toBe(p.stablePrefix + p.user);
  });
});
