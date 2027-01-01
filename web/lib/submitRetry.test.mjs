import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldRetryAutoSubmit, SUBMIT_GRACE_MS } from './submitRetry.ts';

test('retries network failures, server errors, timeouts and rate limits while the grace period lasts', () => {
  for (const status of [0, 500, 502, 503, 504, 408, 429]) assert.equal(shouldRetryAutoSubmit(status, SUBMIT_GRACE_MS), true, String(status));
});

test('stops on answers that will not change', () => {
  for (const status of [400, 403, 409, 410, 413]) assert.equal(shouldRetryAutoSubmit(status, SUBMIT_GRACE_MS), false, String(status));
});

test('stops when the grace period is about to end', () => {
  assert.equal(shouldRetryAutoSubmit(503, 2_000), false);
  assert.equal(shouldRetryAutoSubmit(503, -1), false);
});
