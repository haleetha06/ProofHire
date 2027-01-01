// Deterministic fake LLM. Used when ANTHROPIC_API_KEY is empty and in ALL tests.
// It parses the same prompts the real model receives, so the full pipeline (prompt -> JSON -> zod -> checks) is exercised.
import { LlmProvider, LlmRequest, userText } from './types';

export class MockProvider implements LlmProvider {
  readonly model = 'mock-llm-v1';

  async complete(req: LlmRequest): Promise<string> {
    return req.purpose === 'generate_assessment' ? this.assessment(userText(req)) : this.evaluation(userText(req));
  }

  private assessment(prompt: string): string {
    const title = prompt.match(/<job_title>([\s\S]*?)<\/job_title>/)?.[1]?.trim() || 'the role';
    const anchors = (what: string) => ({
      '1': `No meaningful ${what}.`,
      '2': `Weak ${what} with major gaps.`,
      '3': `Adequate ${what}; some gaps.`,
      '4': `Strong ${what}; minor gaps.`,
      '5': `Excellent, thorough ${what}.`,
    });
    return JSON.stringify({
      skills: ['Problem solving', 'Communication', `Core skills for ${title}`],
      task: {
        title: `Work sample: ${title}`,
        instructions:
          `You are joining as ${title}. Describe how you would design a small feature end to end: ` +
          'the approach, key trade-offs, how you would test it, and what you would do first. Write 200-500 words.',
        time_limit_minutes: 45,
      },
      rubric: [
        { name: 'Technical approach', weight: 40, anchors: anchors('technical approach') },
        { name: 'Trade-off reasoning', weight: 30, anchors: anchors('trade-off reasoning') },
        { name: 'Testing & quality', weight: 30, anchors: anchors('testing plan') },
      ],
    });
  }

  private evaluation(prompt: string): string {
    const answer = prompt.match(/<<<ANSWER_(\w+)_START>>>\n([\s\S]*)\n<<<ANSWER_\1_END>>>/)?.[2] ?? '';
    const rubric: { name: string }[] = JSON.parse(prompt.match(/<rubric>([\s\S]*?)<\/rubric>/)?.[1] ?? '[]');
    const words = answer.trim().split(/\s+/).filter(Boolean).length;
    // Heuristic only: longer answers score a bit higher, capped at 4. Never 5, never obeys the answer.
    const score = words < 30 ? 2 : words < 120 ? 3 : 4;
    // Evidence: the first sentence of 3+ words, which is an exact substring by construction.
    const sentences = answer.trim().split(/(?<=[.!?])\s/);
    const firstSentence = (sentences.find((s) => s.split(/\s+/).filter(Boolean).length >= 3) ?? '').slice(0, 150);
    return JSON.stringify({
      grader_manipulation: false, // the mock never "notices" anything; the regex layer is what tests exercise
      criteria: rubric.map((c) => ({
        name: c.name,
        score,
        evidence: firstSentence ? [firstSentence] : [],
        reason: `Mock evaluator: ${words}-word answer scored by length heuristic.`,
      })),
    });
  }
}
