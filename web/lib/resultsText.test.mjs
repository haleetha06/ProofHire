// Fix 7: the results notice said "Decision support only." twice (the page's bold lead plus the API's label), and
// a job that isn't yours or doesn't exist showed a bare "Not found" with no way back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decisionNote } from './resultsText.ts';

test('the API label loses its repeated lead sentence', () => {
  const label = 'Decision support only. AI scores are proposals; the recruiter makes every final decision.';
  assert.equal(decisionNote(label), 'AI scores are proposals; the recruiter makes every final decision.');
  assert.equal(decisionNote('Something else entirely.'), 'Something else entirely.');
  assert.equal(decisionNote(undefined), '');
});

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the results page uses it', () => {
  assert.match(read('../app/(app)/jobs/[id]/results/ResultsView.tsx'), /<strong>Decision support only\.<\/strong> \{decisionNote\(data\?\.label\)\}/);
});

test('"Not found" on the job and results pages links back to Jobs', () => {
  const nf = read('../components/JobNotFound.tsx');
  assert.match(nf, /<Link href="\/jobs">/);
  for (const page of ['../app/(app)/jobs/[id]/JobView.tsx', '../app/(app)/jobs/[id]/results/ResultsView.tsx']) {
    assert.match(read(page), /error === 'Not found'[^\n]*<JobNotFound \/>/, page);
  }
});
