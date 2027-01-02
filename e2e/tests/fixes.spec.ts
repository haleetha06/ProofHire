// Part A fixes, checked in a real browser (the unit tests only proved the logic and the markup).
import { test, expect, type Page } from '@playwright/test';
import { newRecruiter, loginContext, createJob, approvedJob, invite, watch, inviteIdFor, waitForEvaluation, db, hydrated, PASSWORD } from './helpers';

const LEAVE = /unsaved changes to this assessment/;

/** A recruiter with a job whose assessment is a DRAFT (so the editor is editable), opened from the jobs list. */
async function editorFromJobsList(page: Page) {
  const { api, email } = await newRecruiter();
  const jobId = await createJob(api, 'Back-button job');
  const gen = await api.post(`jobs/${jobId}/assessment/generate`, { data: {} });
  expect(gen.ok()).toBeTruthy();
  await loginContext(page.context(), email);
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Back-button job' }).click();
  await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
  await expect(page.getByLabel('Task title')).toBeVisible();
  return { api, jobId };
}

async function makeEdit(page: Page, text = ' (edited)') {
  await page.getByLabel('Task title').click();
  await page.getByLabel('Task title').press('End');
  await page.getByLabel('Task title').pressSequentially(text);
}

test.describe('Fix 2: leaving the assessment editor with unsaved changes', () => {
  test('Back then Cancel stays with the edits; Back again asks again; Back then OK leaves', async ({ page }) => {
    let answer = false;
    const { dialogs, errors } = watch(page, () => answer);
    const { jobId } = await editorFromJobsList(page);
    const original = await page.getByLabel('Task title').inputValue();
    await makeEdit(page);

    await page.goBack();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0].message).toMatch(LEAVE);
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    await expect(page.getByLabel('Task title')).toHaveValue(`${original} (edited)`);

    // Back twice: the guard re-arms after Cancel, so the second Back asks again.
    await page.goBack();
    await expect.poll(() => dialogs.length).toBe(2);
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    await expect(page.getByLabel('Task title')).toHaveValue(`${original} (edited)`);

    answer = true;
    await page.goBack();
    await expect.poll(() => dialogs.length).toBe(3);
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole('heading', { name: 'Your jobs' })).toBeVisible();

    // Forward goes back to the job page and the app still works.
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    await expect(page.getByLabel('Task title')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('after saving, Back leaves without asking, and Back/Forward then behave normally', async ({ page }) => {
    const { dialogs, errors } = watch(page);
    const { jobId } = await editorFromJobsList(page);
    await makeEdit(page);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole('heading', { name: 'Your jobs' })).toBeVisible();
    expect(dialogs).toEqual([]);

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    await expect(page.getByLabel('Task title')).toHaveValue(/\(edited\)$/);
    expect(errors).toEqual([]);
  });

  test('a link inside the app asks: Cancel stays, OK follows the link', async ({ page }) => {
    let answer = false;
    const { dialogs } = watch(page, () => answer);
    const { jobId } = await editorFromJobsList(page);
    await makeEdit(page);

    await page.getByRole('link', { name: /View results/ }).click();
    await expect.poll(() => dialogs.length).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));

    answer = true;
    await page.getByRole('link', { name: /View results/ }).click();
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}/results$`));
    expect(dialogs[1].message).toMatch(LEAVE);
  });

  test('refresh and closing the tab ask the browser to confirm', async ({ page, browserName }) => {
    const { dialogs } = watch(page, () => false); // "Stay on page"
    await editorFromJobsList(page);
    await makeEdit(page);

    const reload = page.reload({ timeout: 4000 }).catch(() => {}); // "stay" cancels it, so it never finishes
    await expect.poll(() => dialogs.filter((d) => d.type === 'beforeunload').length, { message: `${browserName}: refresh` }).toBe(1);
    await reload;
    await expect(page.getByLabel('Task title')).toHaveValue(/\(edited\)$/);

    await page.close({ runBeforeUnload: true });
    await expect.poll(() => dialogs.filter((d) => d.type === 'beforeunload').length, { message: `${browserName}: close` }).toBe(2);
  });

  test('Back works normally on pages without unsaved edits (clean editor, results, jobs)', async ({ page }) => {
    const { dialogs, errors } = watch(page);
    const { jobId } = await editorFromJobsList(page); // no edits
    await page.getByRole('link', { name: /View results/ }).click();
    await expect(page).toHaveURL(new RegExp(`/results$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    await page.goBack();
    await expect(page).toHaveURL(/\/jobs$/);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
    expect(dialogs).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('an approved (read-only) assessment never asks', async ({ page }) => {
    const { dialogs } = watch(page);
    const { api, email } = await newRecruiter();
    const jobId = await approvedJob(api);
    await loginContext(page.context(), email);
    await page.goto('/jobs');
    await page.goto(`/jobs/${jobId}`);
    await page.goBack();
    await expect(page).toHaveURL(/\/jobs$/);
    expect(dialogs).toEqual([]);
  });
});

test.describe('Fix 1 and 4: candidate start screen, focus moves', () => {
  test('when Start fails, the error is shown on the start screen', async ({ page }) => {
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await page.route('**/api/public/a/*/start', (r) => r.abort('internetdisconnected'));
    await page.getByRole('button', { name: 'Start assessment' }).click();
    // (Next.js adds its own empty role="alert" route announcer, hence the filter.)
    await expect(page.getByRole('alert').filter({ hasText: 'Could not reach the server' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start assessment' })).toBeEnabled();
  });

  test('focus moves to the instructions after Start and to "Thank you" after Submit', async ({ page }) => {
    watch(page);
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await page.getByRole('button', { name: 'Start assessment' }).click();
    await expect(page.getByRole('heading', { name: 'Instructions' })).toBeFocused();
    await page.getByLabel('Your answer').fill('I would compare week over week and check the returns data first.');
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page.getByText(/^Thank you\./)).toBeFocused();
  });

  test('typing straight after Start is never lost to the focus move', async ({ page }) => {
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await page.getByRole('button', { name: 'Start assessment' }).click();
    await page.getByLabel('Your answer').fill('Typed the moment the box appeared.');
    await page.waitForTimeout(200); // give a late focus move the chance to happen
    await expect(page.getByLabel('Your answer')).toHaveValue('Typed the moment the box appeared.');
    await expect(page.getByLabel('Your answer')).toBeFocused();
  });

  test('the focus ring is visible (at least 2px)', async ({ page }) => {
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Start assessment' })).toBeVisible();
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const s = getComputedStyle(el);
      return { tag: el.tagName, style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(ring.tag).toBe('BUTTON');
    expect(ring.style).toBe('solid');
    expect(ring.width).toBeGreaterThanOrEqual(2);
  });

  test('the timer label is plain and the timer is not a live region', async ({ page }) => {
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await page.getByRole('button', { name: 'Start assessment' }).click();
    await expect(page.getByText('Time remaining', { exact: true })).toBeVisible();
    expect(await page.locator('.timer').getAttribute('aria-live')).toBeNull();
  });
});

test.describe('Fix 3: Arabic mixed with English', () => {
  test('answer box, recruiter answer view and evidence quote follow the text direction', async ({ page, browser }) => {
    watch(page);
    const { api, email } = await newRecruiter();
    const jobId = await approvedJob(api);
    const { path, token } = await invite(api, jobId, 'Arabic Candidate');
    const arabic = 'انخفضت المبيعات بنسبة 12% في الأسبوع 3 بسبب SQL query خاطئ في تقرير returns. ثم عادت للارتفاع.';
    await page.goto(path);
    await page.getByRole('button', { name: 'Start assessment' }).click();
    const box = page.getByLabel('Your answer');
    await box.fill(arabic);
    expect(await box.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    await box.fill('Sales fell 12% because of a wrong SQL query. السبب واضح');
    expect(await box.evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
    await box.fill(arabic);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page.getByText(/^Thank you\./)).toBeVisible();
    await waitForEvaluation((await inviteIdFor(token))!);

    const recruiter = await browser.newContext();
    await loginContext(recruiter, email);
    const r = await recruiter.newPage();
    await r.goto(`/jobs/${jobId}/results`);
    await r.getByRole('button', { name: 'Review' }).first().click();
    const answer = r.locator('pre.answer');
    await expect(answer).toContainText('SQL query');
    expect(await answer.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    const quote = r.locator('blockquote').first();
    await expect(quote).toBeVisible();
    expect(await quote.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    await recruiter.close();
  });
});

test.describe('Fixes 5 to 8 in the browser', () => {
  test('5: "Could not reach the server" clears after the next save that works', async ({ page }) => {
    let offline = true;
    watch(page);
    const { api } = await newRecruiter();
    const { path } = await invite(api, await approvedJob(api));
    await page.goto(path);
    await page.getByRole('button', { name: 'Start assessment' }).click();
    await page.getByLabel('Your answer').fill('First part of my answer.');
    await page.route('**/api/public/a/*/submit', (r) => (offline ? r.abort('internetdisconnected') : r.continue()));
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page.getByText('Could not reach the server').first()).toBeVisible();
    offline = false;
    await page.getByLabel('Your answer').pressSequentially(' More.');
    // Autosave runs every 30 s (and when the tab is hidden), not on each key.
    await expect(page.getByText(/Draft saved at/)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('Could not reach the server')).toHaveCount(0);
  });

  test('6: the login error clears when switching to sign up', async ({ page }) => {
    await page.goto('/login');
    await hydrated(page, '#email');
    await page.getByLabel('Email').fill('nobody.here@example.com');
    await page.getByLabel(/^Password/).fill('wrong-password-1');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText(/Invalid email or password/)).toBeVisible();
    await page.getByRole('button', { name: 'Need an account?' }).click();
    await expect(page.getByText(/Invalid email or password/)).toHaveCount(0);
  });

  test('7: Copy says "Copied", or explains what to do if the clipboard refuses', async ({ page, browserName, context }) => {
    const { api, email } = await newRecruiter();
    const jobId = await approvedJob(api);
    await loginContext(context, email);
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`/jobs/${jobId}`);
    await page.getByLabel('Candidate name').fill('Copy Tester');
    await page.getByLabel('Candidate email').fill('copy.tester@example.com');
    const emailBox = page.getByRole('checkbox');
    if (await emailBox.isChecked()) await emailBox.uncheck();
    await page.getByRole('button', { name: 'Create invite link' }).click();
    await page.getByRole('button', { name: 'Copy' }).click();
    const status = page.locator('p[role="status"]').filter({ hasText: /Copied|Couldn't copy/ });
    await expect(status).toBeVisible();
    if (browserName === 'chromium') await expect(status).toHaveText('Copied');
    else if (!(await status.textContent())?.startsWith('Copied')) await expect(status).toContainText('Ctrl+C');
  });

  test('login: an email typed before the page finishes loading is kept, and logging in works', async ({ page }) => {
    const { email } = await newRecruiter();
    await page.goto('/login', { waitUntil: 'commit' });
    await page.getByLabel('Email').fill(email); // as early as the field exists, before React takes over
    await hydrated(page, '#email');
    await page.getByLabel(/^Password/).fill(PASSWORD); // this used to wipe the email in Firefox and WebKit
    await expect(page.getByLabel('Email')).toHaveValue(email);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/jobs$/);
  });

  test('8: a short password gets a plain sentence', async ({ page }) => {
    await page.goto('/login');
    await hydrated(page, '#email');
    await page.getByRole('button', { name: 'Need an account?' }).click();
    await page.getByLabel('Email').fill('short.pw@example.com');
    await page.getByLabel(/^Password/).evaluate((el: HTMLInputElement) => el.removeAttribute('minlength'));
    await page.getByLabel(/^Password/).fill('short');
    await page.getByRole('button', { name: 'Register' }).click();
    await expect(page.getByText('Password must be at least 8 characters.')).toBeVisible();
    await expect(page.getByText(/Too small|expected string/)).toHaveCount(0);
  });
});

test('no real candidate data is touched: everything here is in the e2e database', async () => {
  const rows = await db<{ n: string }>(`SELECT count(*)::text AS n FROM recruiters WHERE email NOT LIKE '%@example.com'`);
  expect(rows[0].n).toBe('0');
});

test.describe('Part B follow-ups', () => {
  test('a failed AI generation shows a plain message, not the technical detail', async ({ page }) => {
    const { api, email } = await newRecruiter();
    // The mock AI turns title words into skills; a long title makes its output fail validation, like a bad AI reply.
    const jobId = await createJob(api, 'Senior principal staff distinguished lead architect for global enterprise platform reliability engineering and operations excellence');
    await loginContext(page.context(), email);
    await page.goto(`/jobs/${jobId}`);
    await page.getByRole('button', { name: 'Generate with AI' }).click();
    await expect(page.getByText("The AI couldn't produce a usable draft this time. Please try Generate again.")).toBeVisible();
    await expect(page.getByText(/LLM|invalid output|attempts|Too big/)).toHaveCount(0);
  });

  test('"Decision support only." appears once on the results page', async ({ page }) => {
    const { api, email } = await newRecruiter();
    const jobId = await approvedJob(api);
    await loginContext(page.context(), email);
    await page.goto(`/jobs/${jobId}/results`);
    const notice = page.locator('p.notice').filter({ hasText: 'Decision support only.' });
    await expect(notice).toBeVisible();
    expect(((await notice.textContent()) ?? '').match(/Decision support only/g)).toHaveLength(1);
    await expect(notice).toContainText('AI scores are proposals');
  });

  test('a job that is not yours (or does not exist) explains itself and links back to Jobs', async ({ page }) => {
    const owner = await newRecruiter('owner');
    const jobId = await createJob(owner.api, 'Owner-only job');
    const other = await newRecruiter('other');
    await loginContext(page.context(), other.email);
    for (const path of [`/jobs/${jobId}`, `/jobs/${jobId}/results`, '/jobs/00000000-0000-0000-0000-000000000000']) {
      await page.goto(path);
      await expect(page.getByText("We couldn't find this job.").filter({ visible: true })).toBeVisible();
      await expect(page.getByText('Owner-only job')).toHaveCount(0);
    }
    await page.getByRole('link', { name: '← Back to your jobs' }).click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole('heading', { name: 'Your jobs' })).toBeVisible();
  });
});
