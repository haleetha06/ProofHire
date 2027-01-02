// Login fix: text typed before the page finished loading was wiped in Firefox and WebKit when the next field was
// typed in. The fields were controlled by React state that never saw the early typing, so React wrote '' back.
// Now the browser owns the values and the form is read on submit, so there is nothing to overwrite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLoginForm } from './loginMode.ts';

test('reads email (trimmed) and password from the submitted form', () => {
  const fd = new FormData();
  fd.set('email', '  early.typist@example.com ');
  fd.set('password', 'pw with spaces ');
  assert.deepEqual(readLoginForm(fd), { email: 'early.typist@example.com', password: 'pw with spaces ' });
  assert.deepEqual(readLoginForm(new FormData()), { email: '', password: '' });
});

test('the login fields are not controlled by React state', () => {
  const src = readFileSync(new URL('../app/(app)/login/page.tsx', import.meta.url), 'utf8');
  for (const id of ['email', 'password']) {
    const input = src.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0] ?? '';
    assert.ok(input, `${id} input exists`);
    assert.doesNotMatch(input, /\bvalue=\{/, `${id} has no value={...}`);
    assert.match(input, new RegExp(`name="${id}"`));
  }
  assert.match(src, /readLoginForm\(new FormData\(e\.currentTarget\)\)/);
});
