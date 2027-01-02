// Fix 3: text the candidate writes can be in a right-to-left language (Arabic, Hebrew, Persian, Urdu). With
// dir="auto" the browser picks the direction from the text itself, so it reads correctly everywhere it is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const candidate = read('../app/(app)/a/[token]/CandidateView.tsx');
const results = read('../app/(app)/jobs/[id]/results/ResultsView.tsx');

test('the answer box follows the direction of what is typed', () => {
  assert.match(candidate, /<textarea id="answer"[^>]*dir="auto"/s);
});

test('the recruiter sees the answer in its own direction', () => {
  assert.match(results, /<pre className="answer" dir="auto">/);
});

test('evidence quotes keep the direction of the answer they quote', () => {
  assert.match(results, /<blockquote key=\{i\} dir="auto">/);
});
