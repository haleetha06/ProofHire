// Pure helpers for editing a rubric (3-5 criteria, integer weights summing to 100). No React, so they're unit tested.
export const MIN_CRITERIA = 3;
export const MAX_CRITERIA = 5;
export const LEVELS = ['1', '2', '3', '4', '5'] as const;

export type Criterion = { name: string; weight: number; anchors: Record<(typeof LEVELS)[number], string> };

export const emptyCriterion = (weight = 0): Criterion => ({
  name: '',
  weight,
  anchors: { '1': '', '2': '', '3': '', '4': '', '5': '' },
});

/**
 * Integer weights that sum to exactly 100, proportional to the current ones (largest-remainder method).
 * All-zero or invalid weights are split evenly. Every criterion keeps at least 1.
 */
export function balanceWeights(weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sum = clean.reduce((a, b) => a + b, 0);
  const shares = sum === 0 ? clean.map(() => 100 / n) : clean.map((w) => (w / sum) * 100);
  const floors = shares.map((s) => Math.max(1, Math.floor(s)));
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  // Hand out what's left to the largest remainders (or take back from the largest weights if minimums overshot).
  const order = shares.map((s, i) => ({ i, rem: s - Math.floor(s) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % n, left--) floors[order[k].i]++;
  const big = floors.map((w, i) => ({ i, w })).sort((a, b) => b.w - a.w || a.i - b.i);
  for (let k = 0; left < 0; k = (k + 1) % n) {
    if (floors[big[k].i] > 1) {
      floors[big[k].i]--;
      left++;
    }
  }
  return floors;
}

export function addCriterion(rubric: Criterion[]): Criterion[] {
  if (rubric.length >= MAX_CRITERIA) return rubric;
  const next = [...rubric, emptyCriterion(Math.round(100 / (rubric.length + 1)))];
  const w = balanceWeights(next.map((c) => c.weight));
  return next.map((c, i) => ({ ...c, weight: w[i] }));
}

export function removeCriterion(rubric: Criterion[], index: number): Criterion[] {
  if (rubric.length <= MIN_CRITERIA) return rubric;
  const next = rubric.filter((_, i) => i !== index);
  const w = balanceWeights(next.map((c) => c.weight));
  return next.map((c, i) => ({ ...c, weight: w[i] }));
}
