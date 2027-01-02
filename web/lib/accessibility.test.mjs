// Fix 4: keyboard and screen reader users.
//  - a focus ring that can be seen: at least 2px, and at least 3:1 contrast against what's behind it (WCAG 2.4.11/1.4.11);
//  - focus moves to the instructions after Start and to the "Thank you" message after Submit;
//  - the timer is not read out every second, only when 5 minutes and 1 minute are left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../app/globals.css');
const candidate = read('../app/(app)/a/[token]/CandidateView.tsx');

// WCAG relative luminance and contrast ratio.
function luminance(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = h.match(/../g).map((h) => parseInt(h, 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const cssVar = (name) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\\b`))?.[1];

function focusRule(selectorStart) {
  const i = css.indexOf(selectorStart);
  assert.ok(i >= 0, `a focus rule starting "${selectorStart}" exists`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  const m = body.match(/outline:\s*(\d+)px\s+solid\s+(var\(--([\w-]+)\)|#[0-9a-fA-F]{6})/);
  assert.ok(m, `the rule sets a solid outline: ${body.trim()}`);
  return { width: Number(m[1]), color: m[3] ? cssVar(m[3]) : m[2] };
}

test('app screens: the focus ring is at least 2px and 3:1 against the page and the cards', () => {
  const { width, color } = focusRule(':where(.app-shell) :focus-visible');
  assert.ok(width >= 2, `width ${width}px`);
  for (const bg of [cssVar('legacy-bg'), cssVar('legacy-card')]) {
    assert.ok(contrast(color, bg) >= 3, `${color} on ${bg} is ${contrast(color, bg).toFixed(2)}:1`);
  }
});

test('landing page: the focus ring is at least 2px and 3:1 against the dark background', () => {
  const { width, color } = focusRule('body:not(:has(.app-shell)) :focus-visible');
  assert.ok(width >= 2, `width ${width}px`);
  for (const bg of [cssVar('color-ink'), cssVar('color-ink-2')]) {
    assert.ok(contrast(color, bg) >= 3, `${color} on ${bg} is ${contrast(color, bg).toFixed(2)}:1`);
  }
});

test('the timer is announced at 5 minutes and 1 minute left, never every second', async () => {
  const { timerAnnouncement } = await import('./timerAnnouncement.ts');
  const s = 1000, m = 60 * s;
  assert.equal(timerAnnouncement(44 * m, 44 * m - s), null, 'an ordinary tick says nothing');
  assert.equal(timerAnnouncement(5 * m + s, 5 * m), '5 minutes left.');
  assert.equal(timerAnnouncement(5 * m, 5 * m - s), null, 'said once, not again on the next tick');
  assert.equal(timerAnnouncement(m + 500, m - 500), '1 minute left.');
  assert.equal(timerAnnouncement(null, 3 * m), null, 'opening the page with 3 minutes left is not a crossing');
  assert.equal(timerAnnouncement(6 * m, 30 * s), '1 minute left.', 'a long gap (sleeping laptop) reports the latest one');
  assert.equal(timerAnnouncement(2 * s, -s), null, 'time-up is handled by the submit message, not here');
});

test('the visible timer is not a live region; a separate hidden region carries the announcements', () => {
  assert.doesNotMatch(candidate, /className="timer"[^>]*aria-live/, 'the ticking timer must not be read out');
  assert.match(candidate, /className="sr-only" aria-live="polite"[^>]*>\s*\{timerNote\}/);
  assert.match(candidate, /timerAnnouncement\(/);
});

test('focus moves to the instructions after Start and to "Thank you" after Submit', () => {
  assert.match(candidate, /<h2[^>]*ref=\{instructionsRef\}[^>]*tabIndex=\{-1\}/);
  assert.match(candidate, /ref=\{thanksRef\}[^>]*tabIndex=\{-1\}/);
  assert.match(candidate, /focusNext\.current = 'instructions'/);
  assert.match(candidate, /focusNext\.current = 'thanks'/);
  assert.match(candidate, /instructionsRef\.current\?\.focus\(\)/);
  assert.match(candidate, /thanksRef\.current\?\.focus\(\)/);
});

test('the focus move runs before paint and never takes focus from a text field', () => {
  const at = candidate.indexOf("focusNext.current === 'instructions' && view?.state");
  const before = candidate.slice(Math.max(0, at - 400), at);
  assert.match(before, /useLayoutEffect\(\(\) => \{/, 'useLayoutEffect, not useEffect');
  assert.match(before, /if \(isTyping\(document\.activeElement\)\) return;/);
});
