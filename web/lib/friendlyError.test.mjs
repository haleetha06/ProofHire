// Fix 8: validation errors used to be shown raw ("Invalid request: password Too small: expected string to have
// >=8 characters"). They are now plain sentences. The samples below are real API responses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { friendlyApiError } from './friendlyError.ts';

test('sign-up with a bad email and a short password', () => {
  const body = { error: 'Invalid request', details: [
    { origin: 'string', code: 'invalid_format', format: 'email', path: ['email'], message: 'Invalid email address' },
    { origin: 'string', code: 'too_small', minimum: 8, inclusive: true, path: ['password'], message: 'Too small: expected string to have >=8 characters' },
  ] };
  assert.equal(friendlyApiError(body, 400), 'Enter a valid email address. Password must be at least 8 characters.');
});

test('missing fields say they are required', () => {
  const body = { error: 'Invalid request', details: [
    { expected: 'string', code: 'invalid_type', path: ['email'], message: 'Invalid input: expected string, received undefined' },
    { expected: 'string', code: 'invalid_type', path: ['password'], message: 'Invalid input: expected string, received undefined' },
  ] };
  assert.equal(friendlyApiError(body, 400), 'Email is required. Password is required.');
});

test('assessment fields are named the way the editor names them', () => {
  const body = { error: 'Invalid request', details: [
    { origin: 'number', code: 'too_small', minimum: 5, path: ['task', 'time_limit_minutes'], message: 'Too small: expected number to be >=5' },
    { origin: 'string', code: 'too_small', minimum: 20, path: ['task', 'instructions'], message: 'Too small: expected string to have >=20 characters' },
    { origin: 'number', code: 'too_big', maximum: 100, path: ['rubric', 1, 'weight'], message: 'Too big: expected number to be <=100' },
    { origin: 'string', code: 'too_small', minimum: 1, path: ['rubric', 0, 'anchors', '3'], message: 'Too small: expected string to have >=1 characters' },
    { origin: 'string', code: 'too_small', minimum: 1, path: ['skills', 2], message: 'Too small' },
    { origin: 'array', code: 'too_small', minimum: 3, path: ['rubric'], message: 'Too small: expected array to have >=3 items' },
  ] };
  assert.equal(friendlyApiError(body, 400), [
    'Time limit must be at least 5 minutes.',
    'Instructions must be at least 20 characters.',
    'Criterion 2 weight must be at most 100.',
    'Criterion 1, score 3 description can\'t be empty.',
    'Skill 3 can\'t be empty.',
    'The rubric needs at least 3 criteria.',
  ].join(' '));
});

test('messages the API wrote for people are kept as they are', () => {
  const body = { error: 'Invalid request', details: [
    { code: 'too_small', minimum: 5, path: ['reason'], message: 'A reason (at least 5 characters) is required to override a score' },
    { code: 'custom', path: ['rubric'], message: 'Criterion weights must add up to 100' },
  ] };
  assert.equal(friendlyApiError(body, 400), 'A reason (at least 5 characters) is required to override a score. Criterion weights must add up to 100.');
});

test('errors without details are passed through; an empty body gets a plain fallback', () => {
  assert.equal(friendlyApiError({ error: 'Invalid email or password' }, 401), 'Invalid email or password');
  assert.equal(friendlyApiError({}, 500), 'Something went wrong on our side (error 500). Please try again.');
  assert.equal(friendlyApiError({ error: 'Invalid request' }, 400), 'Some of the details are not valid. Check the form and try again.');
});

test('the API client uses it, and the timer label is plain', () => {
  const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  assert.match(api, /friendlyApiError\(data, res\.status\)/);
  assert.doesNotMatch(api, /d\.path \?\? \[\]\)\.join\('\.'\)/, 'no more raw "path message" joining');
  const candidate = readFileSync(new URL('../app/(app)/a/[token]/CandidateView.tsx', import.meta.url), 'utf8');
  assert.match(candidate, /<span className="muted">Time remaining<\/span>/);
});
