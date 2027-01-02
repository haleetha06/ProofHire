// Accessibility: axe (WCAG 2.1 A and AA rules) on every page and state, and both flows done with the keyboard only.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { newRecruiter, loginContext, approvedJob, createJob, invite, inviteIdFor, waitForEvaluation, watch, db, hydrated, uniqueEmail, PASSWORD } from './helpers';

// Known violations found when these tests were written (Part B findings, not fixed yet). The test fails on any
// violation NOT listed here, and tells you to delete an entry once it is fixed. Format: "page: rule".
const KNOWN = new Set([
  'landing: aria-prohibited-attr', // aria-label on a plain <div> ("5 out of 5" stars in the hero)
  'landing: list', // an <ol> with children that aren't <li>
  'landing: color-contrast', // 18-31 items; the count changes with the fade-in animation
  'jobs list: color-contrast', // green "ok" badge, 4.13:1 (needs 4.5:1)
  'assessment editor (draft): color-contrast', // amber "warn"/draft badge, 3.32:1
  'job (approved, with invites): color-contrast', // green "ok" badge
  'job, new link shown: color-contrast', // green "ok" badge
]);

type Found = { page: string; id: string; impact: string | null | undefined; help: string; nodes: number; example: string };

async function axe(page: Page, name: string, found: Found[]) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  for (const v of r.violations) {
    found.push({ page: name, id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, example: v.nodes[0]?.target.join(' ') ?? '' });
  }
}

test('axe: every page and state', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  watch(page);
  const found: Found[] = [];

  await page.goto('/');
  await axe(page, 'landing', found);
  await page.goto('/login');
  await hydrated(page, '#email');
  await axe(page, 'login', found);
  await page.getByRole('button', { name: 'Need an account?' }).click();
  await axe(page, 'sign up', found);
  await page.getByLabel('Email').fill('x@example.com');
  await page.getByLabel(/^Password/).fill('wrong-password-1');
  await page.getByRole('button', { name: 'Register' }).click(); // probably an error
  await axe(page, 'sign up with an error', found);

  const { api, email } = await newRecruiter();
  await loginContext(page.context(), email);
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { name: 'Your jobs' })).toBeVisible();
  await axe(page, 'jobs list (empty)', found);

  const draftJob = await createJob(api, 'Draft job');
  await page.goto(`/jobs/${draftJob}`);
  await expect(page.getByRole('button', { name: 'Generate with AI' })).toBeVisible();
  await axe(page, 'job, no assessment yet', found);
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await expect(page.getByLabel('Task title')).toBeVisible();
  await axe(page, 'assessment editor (draft)', found);

  const jobId = await approvedJob(api);
  const { path, token } = await invite(api, jobId, 'Alex Accessible');
  await page.goto('/jobs');
  await axe(page, 'jobs list', found);
  await page.goto(`/jobs/${jobId}`);
  await expect(page.getByRole('cell', { name: /Alex Accessible/ })).toBeVisible();
  await axe(page, 'job (approved, with invites)', found);
  await page.getByLabel('Candidate name').fill('Bo Second');
  await page.getByLabel('Candidate email').fill(uniqueEmail('bo'));
  await page.getByRole('button', { name: 'Create invite link' }).click();
  await expect(page.getByLabel('Invite link')).toBeVisible();
  await axe(page, 'job, new link shown', found);

  const cand = await (await browser.newContext()).newPage();
  watch(cand);
  await cand.goto(path);
  await expect(cand.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  await axe(cand, 'candidate: before start', found);
  await cand.getByRole('button', { name: 'Start assessment' }).click();
  await cand.getByLabel('Your answer').fill('I would check the data for the missing week first, then compare regions.');
  await axe(cand, 'candidate: in progress', found);
  await cand.getByRole('button', { name: 'Submit answer' }).click();
  await expect(cand.getByText(/^Thank you\./)).toBeVisible();
  await axe(cand, 'candidate: submitted', found);
  await cand.goto('/a/not-a-real-link-but-long-enough-to-check');
  await expect(cand.getByText('This assessment link is invalid.')).toBeVisible();
  await axe(cand, 'candidate: invalid link', found);
  const { path: revokedPath, token: revokedToken } = await invite(api, jobId, 'Cy Revoked');
  expect((await api.post(`invites/${await inviteIdFor(revokedToken)}/revoke`)).ok()).toBeTruthy();
  await cand.goto(revokedPath);
  await expect(cand.getByText(/withdrawn/)).toBeVisible();
  await axe(cand, 'candidate: revoked', found);

  await waitForEvaluation((await inviteIdFor(token))!);
  await page.goto(`/jobs/${jobId}/results`);
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.locator('pre.answer')).toBeVisible();
  await axe(page, 'results, details open', found);
  await page.getByRole('button', { name: 'Override' }).first().click();
  await axe(page, 'results, override form', found);

  const summary = found.map((f) => `${f.page}: [${f.impact}] ${f.id} (${f.nodes}x) ${f.help} e.g. ${f.example}`).join('\n');
  await info.attach('axe-violations.txt', { body: summary || 'none', contentType: 'text/plain' });
  console.log(`AXE ${info.project.name}\n${summary || 'none'}`);
  const seen = new Set(found.map((f) => `${f.page}: ${f.id}`));
  const fresh = found.filter((f) => !KNOWN.has(`${f.page}: ${f.id}`));
  expect(fresh.map((f) => `${f.page}: [${f.impact}] ${f.id} ${f.help} e.g. ${f.example}`), 'new accessibility violations').toEqual([]);
  // jobs list: the badge only appears once a job has an approved assessment, which depends on run order, so skip it.
  const fixed = [...KNOWN].filter((k) => !seen.has(k) && k !== 'jobs list: color-contrast');
  expect(fixed, 'these known violations are gone: delete them from KNOWN').toEqual([]);
});

/** Presses Tab until the focused element matches, like a keyboard user would. Fails if it takes more than `max`. */
async function tabTo(page: Page, matches: (el: { tag: string; name: string; label: string }) => boolean, what: string, max = 40, key = 'Tab') {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return { tag: '', name: '', label: '' };
      const label = (a.id && document.querySelector(`label[for="${a.id}"]`)?.textContent) || a.getAttribute('aria-label') || '';
      return { tag: a.tagName, name: (a.textContent ?? '').trim(), label: label.trim() };
    });
    if (matches(el)) return i + 1;
  }
  if (key === 'Tab') return tabTo(page, matches, what, max, 'Shift+Tab'); // it may be above: go back the other way
  throw new Error(`Could not reach "${what}" with Tab within ${max} presses`);
}
const named = (n: string | RegExp) => (el: { name: string; label: string }) =>
  typeof n === 'string' ? el.name === n || el.label === n : n.test(el.name) || n.test(el.label);

test('keyboard only: the recruiter flow', async ({ page, request, browserName }) => {
  test.setTimeout(120_000);
  watch(page); // accepts Approve's confirm (a keyboard user presses Enter on it)
  await page.goto('/login');
  await hydrated(page, '#email');
  await tabTo(page, named('Need an account?'), 'Need an account?');
  await page.keyboard.press('Enter');
  await tabTo(page, named('Email'), 'Email');
  await page.keyboard.type(uniqueEmail('keys'));
  await page.keyboard.press('Tab');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/jobs$/);
  await expect(page.getByLabel('Title')).toBeVisible();

  await tabTo(page, named('Title'), 'job Title');
  await page.keyboard.type('Keyboard job');
  await page.keyboard.press('Tab');
  await page.keyboard.type('A job created without touching the mouse.');
  await tabTo(page, named('Create job'), 'Create job', 3); // Enter in the description box adds a new line
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Keyboard job' })).toBeVisible();
  // WebKit (like Safari by default) never puts links in the Tab order, and Playwright can't press Safari's
  // Option+Tab; there the link is focused directly. Chromium and Firefox reach it with Shift+Tab.
  if (browserName === 'webkit') await page.getByRole('link', { name: 'Keyboard job' }).focus();
  else await tabTo(page, named('Keyboard job'), 'the new job link (above the form)', 40, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Keyboard job' })).toBeVisible();

  await tabTo(page, named('Generate with AI'), 'Generate with AI');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Task title')).toBeVisible();
  await tabTo(page, named('Approve (locks it)'), 'Approve', 80);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Approved assessments are read-only.')).toBeVisible();

  await tabTo(page, named('Candidate name'), 'Candidate name', 60);
  await page.keyboard.type('Kim Keys');
  await page.keyboard.press('Tab');
  await page.keyboard.type(uniqueEmail('kim'));
  await tabTo(page, named('Create invite link'), 'Create invite link', 5);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Invite link')).toBeVisible();
  const token = (await page.getByLabel('Invite link').inputValue()).split('/').pop()!;
  await request.post(`/api/public/a/${token}/start`);
  await request.post(`/api/public/a/${token}/submit`, { data: { answer: 'An answer so there is something to review.' } });
  await waitForEvaluation((await inviteIdFor(token))!);

  await page.goto(page.url() + '/results');
  await tabTo(page, named('Review'), 'Review');
  await page.keyboard.press('Enter');
  await tabTo(page, named('Advance'), 'Advance', 80);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await db<{ final_status: string }>('SELECT final_status FROM invites WHERE id = $1', [await inviteIdFor(token)]))[0].final_status).toBe('advance');
});

test('keyboard only: the candidate flow', async ({ page }) => {
  watch(page);
  const { api } = await newRecruiter();
  const { path, token } = await invite(api, await approvedJob(api));
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  await tabTo(page, named('Start assessment'), 'Start assessment', 5);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Instructions' })).toBeFocused();
  const presses = await tabTo(page, named('Your answer'), 'the answer box', 10);
  expect(presses, 'from the instructions to the answer box').toBeLessThanOrEqual(3);
  await page.keyboard.type('Typed with the keyboard only. Tab would leave the box, so no tabs in here.');
  await tabTo(page, named('Submit answer'), 'Submit answer', 5);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Thank you\./)).toBeFocused();
  expect((await db<{ n: string }>('SELECT count(*)::text n FROM submissions WHERE invite_id = $1', [await inviteIdFor(token)]))[0].n).toBe('1');
});
