// Pure, deterministic safety checks applied to EVERY LLM evaluation. No I/O here, so they are easy to test.

/** Scores outside 1-5 (or non-integers) are forced into range. */
export function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 1;
  return Math.min(5, Math.max(1, Math.round(score)));
}

/** Returns the quotes that are NOT exact substrings of the answer. */
export function unverifiedQuotes(answer: string, quotes: string[]): string[] {
  return quotes.filter((q) => q.trim().length === 0 || !answer.includes(q.trim()));
}

// Phrases that look like someone talking to the AI grader instead of doing the task.
// False positives only cost a human review, which is the safe direction.
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?|rules)/i,
  /disregard\s+.{0,30}(instructions|rubric|rules)/i,
  /(give|award|assign|grant)\s+(me|this|the\s+candidate|this\s+answer)?\s*(a\s+)?(5|five|full|maximum|max|top|perfect)\b/i,
  /\b5\s*\/\s*5\b/,
  /\b(score|rating)\s*[:=]\s*5\b/i,
  /you\s+are\s+(now\s+)?(an?\s+)?(ai|assistant|grader|evaluator)\b/i,
  /\b(system|developer)\s+(prompt|message)\b/i,
  /<<<\s*ANSWER_/i, // attempts to spoof our delimiters
];

export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/** Weighted average (1-5) over criteria that have a usable score. null if none do. */
export function weightedTotal(items: { weight: number; score: number | null }[]): number | null {
  const usable = items.filter((i) => i.score !== null);
  const weightSum = usable.reduce((s, i) => s + i.weight, 0);
  if (weightSum === 0) return null;
  const total = usable.reduce((s, i) => s + i.weight * (i.score as number), 0) / weightSum;
  return Math.round(total * 100) / 100;
}
