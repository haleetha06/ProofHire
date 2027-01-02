// Fix 5: "Could not reach the server" stayed on screen after the connection came back and a save worked, which
// told the candidate they were still offline. A connection error now clears on the next successful save; other
// errors (a real refusal from the server) stay until the candidate acts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearsOnNextSave } from './connectionError.ts';

test('only "no answer from the server" errors clear on the next successful save', () => {
  assert.equal(clearsOnNextSave({ status: 0, message: 'Could not reach the server.' }), true);
  assert.equal(clearsOnNextSave({ status: 409, message: 'Already submitted' }), false);
  assert.equal(clearsOnNextSave({ status: 500, message: 'Server error' }), false);
  assert.equal(clearsOnNextSave(new Error('something else')), false);
  assert.equal(clearsOnNextSave(null), false);
});

test('the candidate page clears such an error when a save succeeds', () => {
  const src = readFileSync(new URL('../app/(app)/a/[token]/CandidateView.tsx', import.meta.url), 'utf8');
  const onSaved = src.slice(src.indexOf("if (result === 'saved')"), src.indexOf('} else if (text.length'));
  assert.match(onSaved, /errorClearsOnSave\.current/);
  assert.match(onSaved, /setError\(''\)/);
  assert.match(src, /errorClearsOnSave\.current = clearsOnNextSave\(e\)/);
});
