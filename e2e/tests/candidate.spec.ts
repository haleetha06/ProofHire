// The candidate journey: start, autosave, refresh, offline and back, submit, time running out, two tabs.
import { test, expect, type Page } from '@playwright/test';
import { newRecruiter, approvedJob, invite, watch, inviteIdFor, db } from './helpers';

/** What a phone does when you switch apps: the page becomes hidden. The candidate page saves at that moment. */
async function hideTab(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
}

const stored = async (token: string) =>
  (await db<{ draft_text: string | null }>('SELECT draft_text FROM invites WHERE id = $1', [await inviteIdFor(token)]))[0].draft_text;
const submissions = async (token: string) =>
  db<{ answer_text: string; auto_submitted: boolean }>('SELECT answer_text, auto_submitted FROM submissions WHERE invite_id = $1', [await inviteIdFor(token)]);

async function startedCandidate(page: Page, opts: { minutes?: number } = {}) {
  const { api } = await newRecruiter();
  const { path, token } = await invite(api, await approvedJob(api, opts));
  await page.goto(path);
  await page.getByRole('button', { name: 'Start assessment' }).click();
  await expect(page.getByRole('heading', { name: 'Instructions' })).toBeVisible();
  return { path, token, box: page.getByLabel('Your answer') };
}

test('start, autosave every 30 seconds, submit', async ({ page }) => {
  await page.clock.install();
  watch(page);
  const { token, box } = await startedCandidate(page);
  await expect(page.getByText('Autosaves every 30 s')).toBeVisible();
  await box.fill('My first idea is to compare this week with the same week last year.');
  await page.clock.runFor(31_000);
  await expect(page.getByText(/Draft saved at/)).toBeVisible();
  expect(await stored(token)).toBe('My first idea is to compare this week with the same week last year.');

  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText(/^Thank you\./)).toBeVisible();
  const subs = await submissions(token);
  expect(subs).toHaveLength(1);
  expect(subs[0].answer_text).toBe('My first idea is to compare this week with the same week last year.');
});

test('refresh: a saved answer comes back, and so does one typed just before refreshing', async ({ page }) => {
  watch(page);
  const { path, token, box } = await startedCandidate(page);
  await box.fill('Saved part.');
  await hideTab(page);
  await expect.poll(() => stored(token)).toBe('Saved part.');
  await page.reload();
  await expect(page.getByLabel('Your answer')).toHaveValue('Saved part.');

  // Typed and refreshed straight away (no autosave yet): the page saves on the way out.
  await page.getByLabel('Your answer').fill('Saved part. Typed right before refresh.');
  await page.reload();
  await expect(page.getByLabel('Your answer')).toHaveValue('Saved part. Typed right before refresh.');
  expect(page.url()).toContain(path);
});

test('offline and back: the failure is shown, nothing is lost, the message clears', async ({ page, context }) => {
  watch(page);
  const { token, box } = await startedCandidate(page);
  await box.fill('Written before the train went into the tunnel.');
  await hideTab(page);
  await expect.poll(() => stored(token)).toBe('Written before the train went into the tunnel.');

  await context.setOffline(true);
  await box.fill('Written before the train went into the tunnel. And more in the tunnel.');
  await hideTab(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Autosave failed' })).toBeVisible();
  await expect(box).toHaveValue(/And more in the tunnel\.$/); // still on screen
  expect(await stored(token)).toBe('Written before the train went into the tunnel.');

  await context.setOffline(false);
  await hideTab(page);
  await expect.poll(() => stored(token)).toBe('Written before the train went into the tunnel. And more in the tunnel.');
  await expect(page.getByText('Autosave failed')).toHaveCount(0);
  await expect(page.getByText(/Draft saved at/)).toBeVisible();

  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText(/^Thank you\./)).toBeVisible();
  expect((await submissions(token))[0].answer_text).toMatch(/And more in the tunnel\.$/);
});

test('submitting while offline says so, keeps the answer, and works once back online', async ({ page, context }) => {
  watch(page);
  const { token, box } = await startedCandidate(page);
  await box.fill('Final answer written on a bad connection.');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not reach the server' })).toBeVisible();
  await expect(box).toHaveValue('Final answer written on a bad connection.');
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText(/^Thank you\./)).toBeVisible();
  expect(await submissions(token)).toHaveLength(1);
});

test('time running out in an open tab submits what is on screen, including unsaved text', async ({ page }) => {
  watch(page);
  const { token, box } = await startedCandidate(page);
  // Move the server's deadline to 6 seconds from now, then reload so the page picks it up.
  await db(`UPDATE invites SET deadline = now() + interval '6 seconds' WHERE id = $1`, [await inviteIdFor(token)]);
  await page.reload();
  await page.getByLabel('Your answer').fill('Typed in the last seconds, never autosaved.');
  await expect(page.getByText(/^Thank you\./)).toBeVisible({ timeout: 20_000 });
  const subs = await submissions(token);
  expect(subs).toHaveLength(1);
  expect(subs[0].answer_text).toBe('Typed in the last seconds, never autosaved.');
});

test('time running out with the tab closed: the server submits the last saved draft', async ({ page, browserName }, info) => {
  test.skip(info.project.name !== 'chromium', 'server behaviour: one browser is enough');
  test.setTimeout(150_000);
  watch(page);
  const { token, box } = await startedCandidate(page);
  await box.fill('Saved draft, then the laptop died.');
  await hideTab(page);
  await expect.poll(() => stored(token)).toBe('Saved draft, then the laptop died.');
  await page.close();
  // Deadline and the 30 s grace are both over; the API's background sweep runs every 60 s.
  await db(`UPDATE invites SET deadline = now() - interval '31 seconds' WHERE id = $1`, [await inviteIdFor(token)]);
  await expect.poll(async () => (await submissions(token)).length, { timeout: 80_000, intervals: [2000] }).toBe(1);
  const [sub] = await submissions(token);
  expect(sub.answer_text).toBe('Saved draft, then the laptop died.');
  expect(sub.auto_submitted).toBe(true);
  expect(browserName).toBe('chromium');
});

test('two tabs on the same link: one submission, and the other tab is told', async ({ page, context }) => {
  watch(page);
  const { path, token, box } = await startedCandidate(page);
  const second = await context.newPage();
  const secondDialogs = watch(second);
  await second.goto(path);
  await expect(second.getByLabel('Your answer')).toBeVisible(); // already started: goes straight to the task

  await box.fill('Answer from the first tab.');
  await second.getByLabel('Your answer').fill('Answer from the second tab.');
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText(/^Thank you\./)).toBeVisible();

  await second.getByRole('button', { name: 'Submit answer' }).click();
  // The second tab says the answer went from elsewhere, that its own text was NOT sent, and keeps it to copy.
  await expect(second.getByRole('alert').filter({ hasText: 'already submitted from another tab or window' })).toBeVisible();
  await expect(second.getByText(/the text in this tab was not sent/)).toBeVisible();
  await expect(second.getByLabel('Text from this tab (not sent)')).toHaveValue('Answer from the second tab.');
  await expect(second.getByLabel('Text from this tab (not sent)')).not.toBeEditable();
  const subs = await submissions(token);
  expect(subs).toHaveLength(1);
  expect(subs[0].answer_text).toBe('Answer from the first tab.');
  expect(secondDialogs.errors).toEqual([]);
  // The tab that did submit shows no such message.
  await expect(page.getByText(/not sent/)).toHaveCount(0);
});

test('two tabs: the other tab also finds out when its autosave is refused', async ({ page, context }) => {
  watch(page);
  const { path, token } = await startedCandidate(page);
  const second = await context.newPage();
  watch(second);
  await second.goto(path);
  await expect(second.getByLabel('Your answer')).toBeVisible(); // loaded while still in progress (WebKit is slow in background tabs)
  await page.getByLabel('Your answer').fill('Sent from the first tab.');
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText(/^Thank you\./)).toBeVisible();

  await second.getByLabel('Your answer').fill('Still typing in the second tab.');
  await hideTab(second); // autosave: refused, because the session is submitted
  await expect(second.getByRole('alert').filter({ hasText: 'already submitted from another tab or window' })).toBeVisible();
  await expect(second.getByLabel('Text from this tab (not sent)')).toHaveValue('Still typing in the second tab.');
  await expect(second.getByText('Autosave failed')).toHaveCount(0);
  expect((await submissions(token))[0].answer_text).toBe('Sent from the first tab.');
});
