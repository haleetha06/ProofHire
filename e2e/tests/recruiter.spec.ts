// The whole recruiter journey through the screens: sign up, job, generate, edit, approve, invite, review,
// override, undo, advance, hold, reject. The candidate's answer is sent through the public API to keep this
// test about the recruiter (the candidate flow has its own file).
import { test, expect, type Page } from '@playwright/test';
import { uniqueEmail, PASSWORD, watch, hydrated, inviteIdFor, waitForEvaluation, db } from './helpers';

/** On phone size, a page should not need sideways scrolling. Soft: reported as a finding, doesn't stop the test. */
async function noSideways(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(over, `${where}: page is ${over}px wider than the screen`).toBeLessThanOrEqual(1);
}

test('recruiter: sign up, create and approve an assessment, invite, review and decide', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { dialogs, errors } = watch(page); // accepts Approve's confirm
  const email = uniqueEmail('flow');

  await test.step('sign up', async () => {
    await page.goto('/login');
    await hydrated(page, '#email');
    await page.getByRole('button', { name: 'Need an account?' }).click();
    await expect(page.getByRole('heading', { name: 'Create recruiter account' })).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await page.getByRole('button', { name: 'Register' }).click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole('heading', { name: 'Your jobs' })).toBeVisible();
    await noSideways(page, 'jobs list');
  });

  await test.step('create a job', async () => {
    await page.getByLabel('Title').fill('Support team lead (e2e)');
    await page.getByLabel(/^Description/).fill('Lead a team of six support agents and improve first-reply time.');
    await page.getByRole('button', { name: 'Create job' }).click();
    await page.getByRole('link', { name: 'Support team lead (e2e)' }).click();
    await expect(page.getByRole('heading', { name: 'Support team lead (e2e)' })).toBeVisible();
  });

  await test.step('generate, edit and save the draft', async () => {
    await page.getByRole('button', { name: 'Generate with AI' }).click();
    await expect(page.getByLabel('Task title')).toBeVisible();
    await page.getByLabel('Task title').fill('Plan the first 30 days');
    await page.getByLabel('Time limit (minutes)').fill('30');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await noSideways(page, 'assessment editor');
  });

  await test.step('approve (locks it)', async () => {
    await page.getByRole('button', { name: 'Approve (locks it)' }).click();
    await expect(page.getByRole('button', { name: 'Create invite link' })).toBeVisible();
    await expect(page.getByText('Approved assessments are read-only.')).toBeVisible();
    await expect(page.getByLabel('Task title')).toBeDisabled();
    await expect(page.getByLabel('Task title')).toHaveValue('Plan the first 30 days');
    expect(dialogs.map((d) => d.message)).toContainEqual(expect.stringMatching(/^Approve this assessment/));
  });

  let token = '';
  await test.step('invite a candidate (no email)', async () => {
    await page.getByLabel('Candidate name').fill('Riley Reviewer');
    await page.getByLabel('Candidate email').fill(uniqueEmail('riley'));
    const sendEmail = page.getByRole('checkbox');
    if (await sendEmail.isChecked()) await sendEmail.uncheck();
    await page.getByRole('button', { name: 'Create invite link' }).click();
    const link = await page.getByLabel('Invite link').inputValue();
    expect(link).toMatch(/\/a\/[\w-]+$/);
    token = link.split('/').pop()!;
    await expect(page.getByRole('cell', { name: 'Riley Reviewer' })).toBeVisible();
    await noSideways(page, 'job page with invites');
  });

  await test.step('the candidate answers', async () => {
    expect((await request.post(`/api/public/a/${token}/start`)).ok()).toBeTruthy();
    const sub = await request.post(`/api/public/a/${token}/submit`, {
      data: { answer: 'Week one I would shadow every agent. Then I would fix the triage queue and measure first-reply time daily.' },
    });
    expect(sub.ok(), await sub.text()).toBeTruthy();
    await waitForEvaluation((await inviteIdFor(token))!);
  });

  const inviteId = await inviteIdFor(token);
  await test.step('review: names hidden, AI score shown as a proposal', async () => {
    await page.getByRole('link', { name: /View results/ }).click();
    await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
    await expect(page.getByText('Decision support only.')).toBeVisible();
    // hidden by default (Next keeps the previous page in the DOM, hidden, so count only what is visible)
    await expect(page.getByText('Riley Reviewer').filter({ visible: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Review' }).click();
    await expect(page.locator('pre.answer')).toContainText('shadow every agent');
    await noSideways(page, 'results with details open');
  });

  await test.step('override a criterion, then undo it', async () => {
    await page.getByRole('button', { name: 'Override' }).first().click();
    const current = Number(await page.getByLabel('New score').inputValue());
    const next = current === 5 ? 1 : 5;
    await page.getByLabel('New score').selectOption(String(next));
    await page.getByLabel('Reason (required)').fill('The plan names a metric and a date; the rubric undervalues that.');
    await page.getByRole('button', { name: 'Save override' }).click();
    await expect.poll(async () => (await db<{ n: string }>(
      `SELECT count(*)::text n FROM criterion_scores cs JOIN evaluations e ON e.id = cs.evaluation_id JOIN submissions s ON s.id = e.submission_id
        WHERE s.invite_id = $1 AND cs.override_score = $2`, [inviteId, next]))[0].n).toBe('1');

    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await page.getByLabel('Why undo this override? (required)').fill('Discussed with the hiring manager; keep the AI score.');
    await page.getByRole('button', { name: 'Undo override' }).click();
    await expect.poll(async () => (await db<{ n: string }>(
      `SELECT count(*)::text n FROM criterion_scores cs JOIN evaluations e ON e.id = cs.evaluation_id JOIN submissions s ON s.id = e.submission_id
        WHERE s.invite_id = $1 AND cs.override_score IS NOT NULL`, [inviteId]))[0].n).toBe('0');
  });

  const status = async () => (await db<{ final_status: string | null }>('SELECT final_status FROM invites WHERE id = $1', [inviteId]))[0].final_status;
  await test.step('advance, then hold, then reject with a reason', async () => {
    await page.getByRole('button', { name: 'Advance' }).click();
    await expect.poll(status).toBe('advance');
    await expect(page.locator('.badge', { hasText: /^advance$/ })).toBeVisible();

    await page.getByRole('button', { name: 'Hold' }).click();
    await expect.poll(status).toBe('hold');

    await page.getByRole('button', { name: 'Reject…' }).click();
    await page.getByLabel(/Why are you rejecting/).fill('Plan does not cover hiring, which is half of this role.');
    await page.getByRole('button', { name: 'Confirm reject' }).click();
    await expect.poll(status).toBe('reject');
    await expect(page.getByText(/Reason on record: Plan does not cover hiring/)).toBeVisible();
  });

  await test.step('everything is in the audit log, and nothing was decided automatically', async () => {
    const kinds = (await db<{ action: string }>(`SELECT action FROM audit_events WHERE invite_id = $1 ORDER BY created_at`, [inviteId])).map((r) => r.action);
    expect(kinds.filter((k) => k === "score_override").length).toBe(2); // the override and its undo
    expect(kinds.filter((k) => k === "decision").length).toBe(3);
  });

  expect(errors).toEqual([]);
});
