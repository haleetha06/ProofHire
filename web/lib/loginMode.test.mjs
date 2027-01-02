// Fix 6: switching between "Log in" and "Create account" used to keep the last error ("Invalid email or password"
// under the sign-up form), which reads as if the new form had already failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { switchLoginMode } from './loginMode.ts';

test('switching mode flips between log in and register and clears the error', () => {
  assert.deepEqual(switchLoginMode('login'), { mode: 'register', error: '' });
  assert.deepEqual(switchLoginMode('register'), { mode: 'login', error: '' });
});

test('the login page uses it for the switch button', () => {
  const src = readFileSync(new URL('../app/(app)/login/page.tsx', import.meta.url), 'utf8');
  assert.match(src, /switchLoginMode\(mode\)/);
  assert.match(src, /setError\(next\.error\)/);
});
