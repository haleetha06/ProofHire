// Two tabs on one link: when the answer was already submitted from the other tab, this tab must say so, say its
// own text was not sent, and keep that text on screen to copy. (It used to say "Thank you. Your answer was
// submitted" and drop this tab's text without a word.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAlreadySubmitted, SUBMITTED_ELSEWHERE } from './otherTab.ts';

test('recognises the server refusing a second submission', () => {
  assert.equal(isAlreadySubmitted({ status: 409, message: 'Already submitted' }), true);
  assert.equal(isAlreadySubmitted({ status: 409, message: 'Session has not been started' }), false);
  assert.equal(isAlreadySubmitted({ status: 0, message: 'Could not reach the server.' }), false);
  assert.equal(isAlreadySubmitted(null), false);
});

test('the message says where it went and that this tab was not sent', () => {
  assert.match(SUBMITTED_ELSEWHERE, /already submitted from another tab or window/);
  assert.match(SUBMITTED_ELSEWHERE, /this tab was not sent/);
});

test('the candidate page keeps this tab\'s text visible, read-only, to copy', () => {
  const src = readFileSync(new URL('../app/(app)/a/[token]/CandidateView.tsx', import.meta.url), 'utf8');
  assert.match(src, /isAlreadySubmitted\(e\)/);
  assert.match(src, /<textarea id="unsent" readOnly dir="auto"/);
  assert.match(src, /\{SUBMITTED_ELSEWHERE\}/);
});
