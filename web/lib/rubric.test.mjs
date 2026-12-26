import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceWeights, addCriterion, removeCriterion, emptyCriterion, MAX_CRITERIA, MIN_CRITERIA } from './rubric.ts';

const sum = (a) => a.reduce((x, y) => x + y, 0);
const rubric = (weights) => weights.map((w, i) => ({ ...emptyCriterion(w), name: `C${i}` }));

test('balanceWeights always returns integers summing to exactly 100, keeping proportions', () => {
  assert.deepEqual(balanceWeights([40, 30, 30]), [40, 30, 30]);
  assert.deepEqual(balanceWeights([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(balanceWeights([20, 10, 10]), [50, 25, 25]);
  assert.deepEqual(balanceWeights([0, 0, 0, 0]), [25, 25, 25, 25]);
  for (const w of [[33, 33, 33], [7, 13, 99, 2], [1000, 1, 1], [NaN, -5, 10], [50, 50, 50, 50, 50]]) {
    const out = balanceWeights(w);
    assert.equal(sum(out), 100, `sum for ${w}`);
    assert.ok(out.every((x) => Number.isInteger(x) && x >= 1), `ints >= 1 for ${w}`);
  }
});

test('adding a criterion gives it a fair share and keeps the total at 100, up to 5', () => {
  let r = addCriterion(rubric([40, 30, 30]));
  assert.equal(r.length, 4);
  assert.equal(sum(r.map((c) => c.weight)), 100);
  assert.equal(r[3].name, '');
  r = addCriterion(r);
  assert.equal(r.length, MAX_CRITERIA);
  assert.equal(addCriterion(r).length, MAX_CRITERIA); // no 6th
});

test('removing a criterion re-spreads its weight, never below 3', () => {
  const r = removeCriterion(rubric([40, 20, 20, 20]), 0);
  assert.deepEqual(r.map((c) => c.name), ['C1', 'C2', 'C3']);
  assert.equal(sum(r.map((c) => c.weight)), 100);
  assert.equal(removeCriterion(rubric([40, 30, 30]), 1).length, MIN_CRITERIA);
});
