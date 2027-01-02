// Invite links: resend (new link), revoke, restore, expired links and mistyped links.
import { test, expect, type Browser, type Page } from '@playwright/test';
import { newRecruiter, loginContext, approvedJob, invite, watch, inviteIdFor, db } from './helpers';

const INVALID = 'This assessment link is invalid.';

async function recruiterOnJob(page: Page, candidates: string[]) {
  const { api, email } = await newRecruiter();
  const jobId = await approvedJob(api);
  const links: Record<string, { path: string; token: string }> = {};
  for (const name of candidates) links[name] = await invite(api, jobId, name);
  await loginContext(page.context(), email);
  await page.goto(`/jobs/${jobId}`);
  return { api, jobId, links };
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });

/** Opens a link as the candidate would: a separate browser with no recruiter cookie. */
async function asCandidate(browser: Browser, path: string) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  watch(p);
  await p.goto(path);
  return { p, close: () => ctx.close() };
}

test('New link: the old link stops working and the new one works', async ({ page, browser }) => {
  const { dialogs } = watch(page);
  const { links } = await recruiterOnJob(page, ['Nia New-Link']);
  await row(page, 'Nia New-Link').getByRole('button', { name: 'New link' }).click();
  expect(dialogs.at(-1)!.message).toMatch(/Send Nia New-Link a new link\? Their current link will stop working\./);
  const fresh = await page.getByLabel('Invite link').inputValue();
  expect(fresh).not.toContain(links['Nia New-Link'].token);

  const old = await asCandidate(browser, links['Nia New-Link'].path);
  await expect(old.p.getByText(INVALID)).toBeVisible();
  await old.close();
  const now = await asCandidate(browser, new URL(fresh).pathname);
  await expect(now.p.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  await now.close();
});

test('Revoke, then Restore: the candidate is told it was withdrawn, then the same link works again', async ({ page, browser, request }) => {
  const { dialogs } = watch(page);
  const { links } = await recruiterOnJob(page, ['Rex Revoked']);
  const { path, token } = links['Rex Revoked'];

  await row(page, 'Rex Revoked').getByRole('button', { name: 'Revoke' }).click();
  expect(dialogs.at(-1)!.message.length).toBeGreaterThan(10);
  await expect(row(page, 'Rex Revoked').getByText('revoked', { exact: true })).toBeVisible();
  const c = await asCandidate(browser, path);
  await expect(c.p.getByText(/This invite was withdrawn by the recruiter/)).toBeVisible();
  expect((await request.post(`/api/public/a/${token}/start`)).status()).toBe(410);

  await row(page, 'Rex Revoked').getByRole('button', { name: 'Restore' }).click();
  await expect(row(page, 'Rex Revoked').getByText('invited', { exact: true })).toBeVisible();
  await c.p.reload();
  await expect(c.p.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  await c.close();
  const audit = await db<{ action: string }>('SELECT action FROM audit_events WHERE invite_id = $1 ORDER BY created_at', [await inviteIdFor(token)]);
  expect(audit.map((a) => a.action)).toEqual(['invite_created', 'invite_revoked', 'invite_restored']);
});

test('Restore session: a started candidate gets their draft and their original deadline back', async ({ page, browser }) => {
  watch(page);
  const { links } = await recruiterOnJob(page, ['Sam Started']);
  const { path, token } = links['Sam Started'];
  const c = await asCandidate(browser, path);
  await c.p.getByRole('button', { name: 'Start assessment' }).click();
  await c.p.getByLabel('Your answer').fill('Half an answer before the link was revoked.');
  await c.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(async () => (await db<{ draft_text: string }>('SELECT draft_text FROM invites WHERE id = $1', [await inviteIdFor(token)]))[0].draft_text)
    .toBe('Half an answer before the link was revoked.');
  const before = (await db<{ deadline: Date }>('SELECT deadline FROM invites WHERE id = $1', [await inviteIdFor(token)]))[0].deadline;

  await page.reload();
  await row(page, 'Sam Started').getByRole('button', { name: 'Revoke' }).click();
  await expect(row(page, 'Sam Started').getByText('revoked', { exact: true })).toBeVisible();
  await row(page, 'Sam Started').getByRole('button', { name: 'Restore session' }).click();
  await expect(row(page, 'Sam Started').getByText('started', { exact: true })).toBeVisible();

  await c.p.reload();
  await expect(c.p.getByLabel('Your answer')).toHaveValue('Half an answer before the link was revoked.');
  const after = (await db<{ deadline: Date }>('SELECT deadline FROM invites WHERE id = $1', [await inviteIdFor(token)]))[0].deadline;
  expect(after.getTime()).toBe(before.getTime());
  await c.close();
});

test('an expired link explains itself, and the recruiter can send a new one', async ({ page, browser }) => {
  watch(page);
  const { links } = await recruiterOnJob(page, ['Eve Expired']);
  const { path, token } = links['Eve Expired'];
  await db(`UPDATE invites SET expires_at = now() - interval '1 minute' WHERE id = $1`, [await inviteIdFor(token)]);

  const c = await asCandidate(browser, path);
  await expect(c.p.getByText(/This invite link has expired because it wasn.t opened in time/)).toBeVisible();
  await expect(c.p.getByRole('button', { name: 'Start assessment' })).toHaveCount(0);

  await page.reload();
  await expect(row(page, 'Eve Expired').getByText('link expired (never opened)')).toBeVisible();
  await row(page, 'Eve Expired').getByRole('button', { name: 'New link' }).click();
  const fresh = await page.getByLabel('Invite link').inputValue();
  await c.p.goto(new URL(fresh).pathname);
  await expect(c.p.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  await c.close();
});

test('mistyped and made-up links all say the link is invalid (no crash, no other candidate)', async ({ page, request }) => {
  const { errors } = watch(page);
  const { api } = await newRecruiter();
  const { token } = await invite(api, await approvedJob(api));
  const flip = (t: string, i: number) => t.slice(0, i) + (t[i] === 'a' ? 'b' : 'a') + t.slice(i + 1);
  const variants = {
    'one character changed': flip(token, 5),
    'last character missing': token.slice(0, -1),
    'extra character': token + 'x',
    'upper case': token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase(),
    'too short': 'abc',
    'made up, right length': 'x'.repeat(token.length),
    'with a space': `${token.slice(0, 10)} ${token.slice(10)}`,
  };
  for (const [what, t] of Object.entries(variants)) {
    await page.goto(`/a/${encodeURIComponent(t)}`);
    await expect(page.getByText(INVALID), what).toBeVisible();
    expect((await request.post(`/api/public/a/${encodeURIComponent(t)}/start`)).status(), what).toBe(404);
  }
  // The real link still works afterwards (the tries above didn't lock it).
  await page.goto(`/a/${token}`);
  await expect(page.getByRole('button', { name: 'Start assessment' })).toBeVisible();
  expect(errors).toEqual([]);
});
