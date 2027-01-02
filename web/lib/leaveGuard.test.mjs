// Fix 2: leaving the assessment editor with unsaved edits asks first, for every way of leaving:
// links inside the app, the Back button, refresh and closing the tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installLeaveGuard, LEAVE_MESSAGE } from './leaveGuard.ts';

/** A minimal browser window: event targets, a history stack and a location. */
function fakeWindow() {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.location = new URL('http://localhost:3000/jobs/1');
  const stack = [{ state: { next: 'tree' }, url: win.location.href }];
  let index = 0;
  win.history = {
    get state() { return stack[index].state; },
    get length() { return stack.length; },
    pushState(state, _t, url) { stack.splice(index + 1); stack.push({ state, url: String(url) }); index++; },
    back() { if (index > 0) { index--; win.dispatchEvent(Object.assign(new Event('popstate'), { state: stack[index].state })); } },
  };
  win.stackInfo = () => ({ index, length: stack.length });
  return win;
}

function clickLink(win, href, extra = {}) {
  const anchor = {
    href: new URL(href, win.location.href).href,
    target: extra.target ?? '',
    hasAttribute: (name) => name === 'download' && !!extra.download,
    closest: (sel) => (sel === 'a[href]' ? anchor : null),
  };
  const ev = new Event('click', { cancelable: true, bubbles: true });
  Object.assign(ev, { button: 0, metaKey: false, ctrlKey: !!extra.ctrlKey, shiftKey: false, altKey: false });
  Object.defineProperty(ev, 'target', { value: { closest: anchor.closest } });
  let reachedApp = false;
  ev.stopPropagation = () => { ev.stopped = true; };
  win.document.dispatchEvent(ev);
  if (!ev.stopped) reachedApp = true;
  return { prevented: ev.defaultPrevented, reachedApp };
}

function setup(dirty, answers = []) {
  const win = fakeWindow();
  const asked = [];
  const guard = installLeaveGuard(win, {
    isDirty: () => dirty.value,
    ask: (msg) => { asked.push(msg); return answers.shift() ?? false; },
  });
  return { win, asked, guard };
}

test('refresh or closing the tab: the browser is asked to warn only while there are unsaved changes', () => {
  const dirty = { value: false };
  const { win, guard } = setup(dirty);
  const clean = new Event('beforeunload', { cancelable: true });
  win.dispatchEvent(clean);
  assert.equal(clean.defaultPrevented, false);
  dirty.value = true; guard.update();
  const unsaved = new Event('beforeunload', { cancelable: true });
  win.dispatchEvent(unsaved);
  assert.equal(unsaved.defaultPrevented, true);
});

test('a link inside the app asks first; "stay" keeps the page, "leave" lets the link work', () => {
  const dirty = { value: true };
  const { win, asked, guard } = setup(dirty, [false, true]);
  guard.update();
  const stay = clickLink(win, '/jobs');
  assert.deepEqual(stay, { prevented: true, reachedApp: false });
  assert.deepEqual(asked, [LEAVE_MESSAGE]);
  const leave = clickLink(win, '/jobs');
  assert.deepEqual(leave, { prevented: false, reachedApp: true });
});

test('no question for links when nothing changed, for new tabs, downloads or same-page anchors', () => {
  const dirty = { value: false };
  const { win, asked, guard } = setup(dirty);
  assert.equal(clickLink(win, '/jobs').prevented, false);
  dirty.value = true; guard.update();
  assert.equal(clickLink(win, '/jobs', { target: '_blank' }).prevented, false);
  assert.equal(clickLink(win, '/jobs', { ctrlKey: true }).prevented, false);
  assert.equal(clickLink(win, '/file.csv', { download: true }).prevented, false);
  assert.equal(clickLink(win, '#rubric').prevented, false);
  assert.deepEqual(asked, []);
});

test('Back asks first: "stay" keeps you on the editor, "leave" goes back', () => {
  const dirty = { value: true };
  const { win, asked, guard } = setup(dirty, [false, true]);
  guard.update(); // unsaved changes: a guard entry is added to history
  assert.equal(win.stackInfo().length, 2);
  win.history.back(); // Back pressed: answer "stay"
  assert.equal(asked.length, 1);
  assert.equal(win.stackInfo().index, 1, 'the guard entry is put back, so the page stays');
  win.history.back(); // Back again: answer "leave"
  assert.equal(asked.length, 2);
  assert.equal(win.stackInfo().index, -1 + 1, 'went back past the editor');
});

test('after saving, Back goes straight back without asking', () => {
  const dirty = { value: true };
  const { win, asked, guard } = setup(dirty);
  guard.update();
  dirty.value = false; guard.update();
  win.history.back();
  assert.deepEqual(asked, []);
  assert.equal(win.stackInfo().index, 0);
});

test('removing the guard removes every listener', () => {
  const dirty = { value: true };
  const { win, asked, guard } = setup(dirty);
  guard.update();
  guard.dispose();
  const ev = new Event('beforeunload', { cancelable: true });
  win.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false);
  assert.equal(clickLink(win, '/jobs').prevented, false);
  assert.deepEqual(asked, []);
});

test('the editor knows when it has unsaved changes', async () => {
  const { isDraftDirty } = await import('./assessmentRequest.ts');
  const saved = { status: 'draft', skills: ['SQL', 'Writing'], task: { title: 'T', instructions: 'I', time_limit_minutes: 45 }, rubric: [{ name: 'A', weight: 100 }] };
  const copy = structuredClone(saved);
  assert.equal(isDraftDirty(saved, copy, 'SQL, Writing'), false);
  assert.equal(isDraftDirty(saved, copy, 'SQL,  Writing '), false, 'spacing alone is not a change');
  assert.equal(isDraftDirty(saved, copy, 'SQL'), true);
  assert.equal(isDraftDirty(saved, { ...copy, task: { ...copy.task, time_limit_minutes: 30 } }, 'SQL, Writing'), true);
  assert.equal(isDraftDirty(saved, { ...copy, rubric: [{ name: 'A', weight: 90 }] }, 'SQL, Writing'), true);
  assert.equal(isDraftDirty({ ...saved, status: 'approved' }, { ...copy, skills: [] }, ''), false, 'approved is read-only');
});

test('the assessment editor uses the guard', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../components/AssessmentEditor.tsx', import.meta.url), 'utf8');
  assert.match(src, /installLeaveGuard\(window/);
  assert.match(src, /isDraftDirty\(/);
});
