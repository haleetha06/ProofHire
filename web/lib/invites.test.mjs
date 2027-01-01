import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revokeWarning, canRestore, restoreNote } from './invites.ts';

const now = Date.parse('2027-01-01T12:00:00Z');
const base = { name: 'Casey', started_at: null, deadline: null, submitted_at: null, revoked_at: null, expired: false };

test('revoking someone mid-task warns clearly, with the time they have left', () => {
  const w = revokeWarning({ ...base, started_at: '2027-01-01T11:40:00Z', deadline: '2027-01-01T12:23:00Z' }, now);
  assert.match(w, /already STARTED/);
  assert.match(w, /about 23 minutes left/);
  assert.match(w, /locks them out of their session right away/);
  assert.match(w, /deadline does not move/);
});

test('revoking an unopened invite gets the short confirmation', () => {
  const w = revokeWarning(base, now);
  assert.doesNotMatch(w, /STARTED/);
  assert.match(w, /link will stop working/);
});

test('an expired session is not described as in progress', () => {
  const w = revokeWarning({ ...base, started_at: '2027-01-01T10:00:00Z', deadline: '2027-01-01T11:00:00Z', expired: true }, now);
  assert.doesNotMatch(w, /STARTED/);
});

test('restore is offered only for revoked invites without a submission', () => {
  assert.equal(canRestore(base), false);
  assert.equal(canRestore({ ...base, revoked_at: '2027-01-01T11:50:00Z' }), true);
  assert.equal(canRestore({ ...base, revoked_at: '2027-01-01T11:50:00Z', submitted_at: '2027-01-01T11:55:00Z' }), false);
});

test('restore says the deadline stays, or that the draft will be submitted when time is up', () => {
  const started = { ...base, revoked_at: 'x', started_at: '2027-01-01T11:40:00Z' };
  assert.match(restoreNote({ ...started, deadline: '2027-01-01T12:23:00Z' }, now), /deadline stays/);
  assert.match(restoreNote({ ...started, deadline: '2027-01-01T11:50:00Z' }, now), /draft will be submitted/);
  assert.match(restoreNote({ ...base, revoked_at: 'x' }, now), /original link works again/);
});
