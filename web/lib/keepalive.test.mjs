// Safari refresh fix: the save made while the page is being left must use keepalive, or Safari cancels it.
// Safari fires pagehide on refresh while visibilityState is still "visible", so "hidden" alone wasn't enough.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepaliveAllowed, KEEPALIVE_MAX_BYTES } from './keepalive.ts';

const body = (text) => JSON.stringify({ text });

test('keepalive when the page is being left, even if it still counts as visible (Safari refresh)', () => {
  assert.equal(keepaliveAllowed(body('hi'), { hidden: false, leaving: true }), true);
  assert.equal(keepaliveAllowed(body('hi'), { hidden: true, leaving: false }), true);
  assert.equal(keepaliveAllowed(body('hi'), { hidden: false, leaving: false }), false, 'ordinary autosave');
});

test('the 64 KB limit counts bytes, so long right-to-left answers are measured correctly', () => {
  assert.ok(KEEPALIVE_MAX_BYTES <= 64 * 1024);
  const arabic = 'م'.repeat(40_000); // 40,000 characters, 80,000 bytes
  assert.equal(keepaliveAllowed(body(arabic), { hidden: true, leaving: true }), false);
  assert.equal(keepaliveAllowed(body('a'.repeat(50_000)), { hidden: true, leaving: true }), true);
});

test('the candidate page marks the page as leaving before the pagehide save', () => {
  const src = readFileSync(new URL('../app/(app)/a/[token]/CandidateView.tsx', import.meta.url), 'utf8');
  assert.match(src, /keepalive: keepaliveAllowed\(body, \{ hidden: document\.visibilityState === 'hidden', leaving: leaving\.current \}\)/);
  assert.match(src, /const onPageHide = \(\) => \{\s*leaving\.current = true;/);
});
