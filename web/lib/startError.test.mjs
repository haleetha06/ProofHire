// Fix 1: if Start fails (no connection, server error), the candidate must see why. The error used to be stored but
// only rendered inside the in-progress screen, so on the start screen a failed click did nothing visible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../app/(app)/a/[token]/CandidateView.tsx', import.meta.url), 'utf8');

test('the start screen renders the error next to the Start button', () => {
  const block = src.slice(src.indexOf("view.state === 'not_started'"), src.indexOf("view.state === 'in_progress'"));
  assert.ok(block.includes('Start assessment'), 'found the start screen');
  assert.match(block, /error\??\.?\w*\s*&&\s*<p className="error" role="alert">/, 'the start screen shows the error');
});
