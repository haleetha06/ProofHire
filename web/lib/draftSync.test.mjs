// Run with: npm test (in web/). Uses Node's built-in test runner; Node 22.18+ loads the .ts module directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraftSync } from './draftSync.ts';

test('a rejected save (e.g. 429) is NOT marked saved, so the next autosave resends it', async () => {
  const sent = [];
  let reply = false; // first: server says 429
  const sync = createDraftSync(async (text) => { sent.push(text); return reply; });

  assert.equal(await sync.save('final edits'), 'failed');
  assert.equal(sync.isDirty('final edits'), true); // the old code believed this was saved
  reply = true;
  assert.equal(await sync.save('final edits'), 'saved');
  assert.deepEqual(sent, ['final edits', 'final edits']);
  assert.equal(sync.isDirty('final edits'), false);
});

test('a network error is not marked saved either', async () => {
  const sync = createDraftSync(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(await sync.save('text'), 'failed');
  assert.equal(sync.isDirty('text'), true);
});

test('unchanged text is not resent', async () => {
  let calls = 0;
  const sync = createDraftSync(async () => { calls++; return true; }, 'loaded draft');
  assert.equal(await sync.save('loaded draft'), 'unchanged');
  assert.equal(calls, 0);
});

test('tab hide + page hide firing together send the text once, not twice', async () => {
  let calls = 0;
  let finish;
  const sync = createDraftSync(() => { calls++; return new Promise((r) => { finish = r; }); });
  const a = sync.save('typed text');
  const b = sync.save('typed text'); // second event while the first request is in flight
  finish(true);
  assert.deepEqual(await Promise.all([a, b]), ['saved', 'unchanged']);
  assert.equal(calls, 1);
});

test('newer text typed while a save is in flight is still saved afterwards', async () => {
  const sent = [];
  const sync = createDraftSync(async (t) => { sent.push(t); return true; });
  await Promise.all([sync.save('v1'), sync.save('v2')]);
  assert.deepEqual(sent, ['v1', 'v2']);
  assert.equal(sync.saved, 'v2');
});
