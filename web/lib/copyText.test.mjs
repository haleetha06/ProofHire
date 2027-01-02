// Fix 7: the Copy button gave no sign it had worked, and failed silently where the clipboard isn't available
// (plain http on a non-localhost address, permission denied, older browsers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyText, COPY_MESSAGE } from './copyText.ts';

test('reports "copied" when the clipboard accepts the text', async () => {
  let got = '';
  assert.equal(await copyText('https://x/a/1', { writeText: async (t) => { got = t; } }), 'copied');
  assert.equal(got, 'https://x/a/1');
});

test('reports "failed" when the clipboard refuses, or there is none', async () => {
  assert.equal(await copyText('x', { writeText: async () => { throw new Error('NotAllowedError'); } }), 'failed');
  assert.equal(await copyText('x', undefined), 'failed');
  assert.equal(await copyText('x', {}), 'failed');
});

test('the messages say what happened and what to do', () => {
  assert.equal(COPY_MESSAGE.copied, 'Copied');
  assert.match(COPY_MESSAGE.failed, /Couldn't copy/);
  assert.match(COPY_MESSAGE.failed, /Ctrl\+C/);
});

test('the invite panel shows the outcome in a status message', () => {
  const src = readFileSync(new URL('../components/Invites.tsx', import.meta.url), 'utf8');
  assert.match(src, /await copyText\(issued\.link\)/);
  assert.match(src, /role="status"[^>]*>\s*\{copyState \? COPY_MESSAGE\[copyState\] : ''\}/);
});
