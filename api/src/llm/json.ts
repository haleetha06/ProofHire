// Ask the LLM for JSON, validate it with zod, retry once on bad output.
import { z } from 'zod';
import { LlmCallMeta, LlmOutputError, LlmProvider, LlmRequest } from './types';

/** Pulls the JSON object out of a reply, tolerating ```json fences or stray prose. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(candidate.slice(start, end + 1));
}

export async function callJson<S extends z.ZodTypeAny>(
  llm: LlmProvider,
  req: LlmRequest,
  schema: S,
  meta?: LlmCallMeta,
): Promise<z.infer<S>> {
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const user =
      attempt === 1
        ? req.user
        : `${req.user}\n\nYour previous reply was invalid (${lastError}). Reply with ONLY the JSON object matching the schema.`;
    const reply = await llm.complete({ ...req, user });
    const raw = typeof reply === 'string' ? reply : reply.text;
    if (meta) meta.servedModel = typeof reply === 'string' ? llm.model : reply.servedModel;
    try {
      return schema.parse(extractJson(raw));
    } catch (err) {
      lastError = err instanceof z.ZodError ? err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : (err as Error).message;
      lastError = lastError.slice(0, 500);
    }
  }
  throw new LlmOutputError(`LLM returned invalid output after 2 attempts: ${lastError}`);
}
