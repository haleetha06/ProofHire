// Security: another recruiter can't see or change anything; logged-out users are blocked; script tags in every
// text field show as plain text; an old session stops working after logout.
import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test';
import { newRecruiter, loginContext, approvedJob, invite, inviteIdFor, waitForEvaluation, watch, db, PASSWORD } from './helpers';
import { E2E } from './env';

const apiOnly = (name: string) => name !== 'chromium'; // browser-independent: run once

/** Recruiter A with one of everything: job, approved assessment, invite, submission, evaluation, override. */
async function recruiterWithEverything() {
  const a = await newRecruiter('owner');
  const jobId = await approvedJob(a.api);
  const { token } = await invite(a.api, jobId, 'Private Person');
  const pub = await pwRequest.newContext({ baseURL: `${E2E.web}/api/` });
  expect((await pub.post(`public/a/${token}/start`)).ok()).toBeTruthy();
  expect((await pub.post(`public/a/${token}/submit`, { data: { answer: 'An answer only the owner may read.' } })).ok()).toBeTruthy();
  const inviteId = (await inviteIdFor(token))!;
  await waitForEvaluation(inviteId);
  const [ids] = await db<{ submission_id: string; score_id: string }>(
    `SELECT s.id submission_id, cs.id score_id FROM submissions s JOIN evaluations e ON e.submission_id = s.id
       JOIN criterion_scores cs ON cs.evaluation_id = e.id WHERE s.invite_id = $1 LIMIT 1`, [inviteId]);
  expect((await a.api.patch(`criterion-scores/${ids.score_id}/override`, { data: { score: 4, reason: 'Owner override for the test.' } })).ok()).toBeTruthy();
  return { ...a, jobId, inviteId, ...ids, token };
}

/** Everything a recruiter can call, aimed at someone else's things. */
function attacks(t: { jobId: string; inviteId: string; submission_id: string; score_id: string }) {
  const body = { skills: ['x'], task: { title: 'Hijacked', instructions: 'x'.repeat(30), time_limit_minutes: 30 }, rubric: [] };
  return [
    ['GET', `jobs/${t.jobId}`], ['GET', `jobs/${t.jobId}/assessment`], ['GET', `jobs/${t.jobId}/invites`],
    ['GET', `jobs/${t.jobId}/results`], ['GET', `jobs/${t.jobId}/audit`],
    ['PUT', `jobs/${t.jobId}/assessment`, body], ['POST', `jobs/${t.jobId}/assessment/generate`, { replace: true }],
    ['POST', `jobs/${t.jobId}/assessment/approve`], ['POST', `jobs/${t.jobId}/invites`, { name: 'Intruder', email: 'intruder@example.com', send_email: false }],
    ['POST', `jobs/${t.jobId}/reveal-names`],
    ['POST', `invites/${t.inviteId}/resend`, { send_email: false }], ['POST', `invites/${t.inviteId}/revoke`],
    ['POST', `invites/${t.inviteId}/restore`], ['PATCH', `invites/${t.inviteId}/decision`, { status: 'reject', reason: 'Not my candidate at all' }],
    ['PATCH', `criterion-scores/${t.score_id}/override`, { score: 1, reason: 'Sabotage attempt here' }],
    ['DELETE', `criterion-scores/${t.score_id}/override`, { reason: 'Sabotage attempt here' }],
    ['POST', `submissions/${t.submission_id}/evaluate`],
  ] as [string, string, object?][];
}

async function call(api: APIRequestContext, [method, url, data]: [string, string, object?]) {
  return api.fetch(url, { method, data });
}

/** Everything about the owner's job that an attack could change. */
async function snapshot(t: { jobId: string; inviteId: string }) {
  return JSON.stringify(await db(
    `SELECT j.title, a.status, a.task_title, a.instructions, a.rubric, i.final_status, i.revoked_at, i.token_hash, s.answer_text,
            (SELECT json_agg(cs.override_score ORDER BY cs.id) FROM criterion_scores cs JOIN evaluations e ON e.id = cs.evaluation_id
              WHERE e.submission_id = s.id) AS overrides,
            (SELECT count(*) FROM invites WHERE assessment_id = a.id) AS invites
       FROM jobs j JOIN assessments a ON a.job_id = j.id JOIN invites i ON i.assessment_id = a.id JOIN submissions s ON s.invite_id = i.id
      WHERE j.id = $1 AND i.id = $2`,
    [t.jobId, t.inviteId]));
}

test('another recruiter can see none of it and change none of it', async ({}, info) => {
  test.skip(apiOnly(info.project.name), 'API check; one browser is enough');
  const owner = await recruiterWithEverything();
  const before = await snapshot(owner);
  const other = await newRecruiter('other');

  const list = await (await other.api.get('jobs')).json();
  expect(JSON.stringify(list)).not.toContain(owner.jobId);
  for (const a of attacks(owner)) {
    const res = await call(other.api, a);
    expect([403, 404], `${a[0]} ${a[1]} returned ${res.status()}: ${(await res.text()).slice(0, 120)}`).toContain(res.status());
    expect(await res.text(), `${a[0]} ${a[1]} leaks`).not.toMatch(/Private Person|An answer only the owner may read/);
  }
  expect(await snapshot(owner)).toBe(before);
  const audits = await db<{ n: string }>(`SELECT count(*)::text n FROM audit_events WHERE job_id = $1 AND actor_id <> (SELECT id FROM recruiters WHERE email = $2)`, [owner.jobId, owner.email]);
  expect(audits[0].n).toBe('0');
});

test("another recruiter opening the owner's pages in the browser sees no data", async ({ page }) => {
  const owner = await recruiterWithEverything();
  const other = await newRecruiter('other');
  await loginContext(page.context(), other.email);
  for (const path of [`/jobs/${owner.jobId}`, `/jobs/${owner.jobId}/results`]) {
    await page.goto(path);
    await expect(page.getByText('Not found', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(/Private Person|An answer only the owner may read/)).toHaveCount(0);
  }
});

test('logged out: every recruiter call is refused, and the pages send you to log in', async ({ page }, info) => {
  const owner = await recruiterWithEverything();
  if (!apiOnly(info.project.name)) {
    const anon = await pwRequest.newContext({ baseURL: `${E2E.web}/api/`, extraHTTPHeaders: { 'X-ProofHire-CSRF': '1' } });
    for (const a of [['GET', 'jobs'], ['POST', 'jobs', { title: 'Anon job', description: 'Should never be created.' }], ...attacks(owner)] as [string, string, object?][]) {
      const res = await call(anon, a);
      expect(res.status(), `${a[0]} ${a[1]}`).toBe(401);
    }
  }
  for (const path of ['/jobs', `/jobs/${owner.jobId}`, `/jobs/${owner.jobId}/results`]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login$/);
    await expect(page.getByText(/Private Person|An answer only the owner may read/)).toHaveCount(0);
  }
});

test('a write without the CSRF header is refused even with a valid session', async ({}, info) => {
  test.skip(apiOnly(info.project.name), 'API check; one browser is enough');
  const { email } = await newRecruiter();
  const bare = await pwRequest.newContext({ baseURL: `${E2E.web}/api/` });
  expect((await bare.post('auth/login', { data: { email, password: PASSWORD }, headers: { 'X-ProofHire-CSRF': '1' } })).ok()).toBeTruthy();
  const res = await bare.post('jobs', { data: { title: 'Forged job', description: 'Sent from another site.' } });
  expect(res.status()).toBe(403);
});

test('logging out ends the old session everywhere (copied cookie and bearer token)', async ({ page, browser }) => {
  const { email } = await newRecruiter();
  await loginContext(page.context(), email);
  const copied = await page.context().storageState(); // the cookie someone could have copied
  const bearer = await pwRequest.newContext({ baseURL: `${E2E.web}/api/` });
  const { token } = await (await bearer.post('auth/login?mode=bearer', { data: { email, password: PASSWORD }, headers: { 'X-ProofHire-CSRF': '1' } })).json();
  expect((await bearer.get('jobs', { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(200);

  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  const thief = await browser.newContext({ storageState: copied });
  expect((await thief.request.get('/api/jobs')).status()).toBe(401);
  const p = await thief.newPage();
  await p.goto('/jobs');
  await expect(p).toHaveURL(/\/login$/);
  await thief.close();
  expect((await bearer.get('jobs', { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(401);
});

// Script tags and event handlers in every text field. If any of them ran, window.__xss would be set or a dialog
// would open. They must show up as the literal text.
const XSS = `<script>window.__xss=1</script><img src=x onerror="window.__xss=1"><svg onload="window.__xss=1">`;
const tag = (field: string) => `${field}:${XSS}`;
// The job title is short: the mock AI turns title words into skills, which have a 100-character limit.
const SHORT_XSS = `<img src=x onerror="window.__xss=1">`;

test('script tags in every text field show as plain text and never run', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { dialogs } = watch(page);
  const { api, email } = await newRecruiter();

  const job = await (await api.post('jobs', { data: { title: `title:${SHORT_XSS}`, description: tag('description') } })).json();
  const genRes = await api.post(`jobs/${job.id}/assessment/generate`, { data: {} });
  expect(genRes.ok(), `job ${JSON.stringify(job).slice(0, 200)} / generate ${await genRes.text()}`).toBeTruthy();
  const gen = await genRes.json();
  const rubric = gen.rubric.map((c: { weight: number; anchors: Record<string, string> }, i: number) => ({
    ...c, name: `c${i}:${SHORT_XSS}`, anchors: Object.fromEntries(Object.keys(c.anchors).map((k) => [k, tag(`anchor${i}.${k}`)])),
  }));
  const put = await api.put(`jobs/${job.id}/assessment`, { data: {
    skills: [`skill:${SHORT_XSS}`], task: { ...gen.task, title: tag('tasktitle'), instructions: tag('instructions') }, rubric } });
  expect(put.ok(), await put.text()).toBeTruthy();
  expect((await api.post(`jobs/${job.id}/assessment/approve`)).ok()).toBeTruthy();
  const { token, path } = await invite(api, job.id, tag('candidatename'));

  // Candidate page, then the answer.
  const cand = await browser.newContext();
  const cp = await cand.newPage();
  const candWatch = watch(cp);
  await cp.goto(path);
  await cp.getByRole('button', { name: 'Start assessment' }).click();
  await expect(cp.getByText(tag('instructions'))).toBeVisible();
  await cp.getByLabel('Your answer').fill(tag('answer'));
  await cp.getByRole('button', { name: 'Submit answer' }).click();
  await expect(cp.getByText(/^Thank you\./)).toBeVisible();
  expect(await cp.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
  expect(candWatch.dialogs.filter((d) => d.type !== 'confirm')).toEqual([]);
  await cand.close();
  const inviteId = (await inviteIdFor(token))!;
  await waitForEvaluation(inviteId);

  // Override, undo and reject reasons.
  const [s] = await db<{ id: string }>(`SELECT cs.id FROM criterion_scores cs JOIN evaluations e ON e.id = cs.evaluation_id JOIN submissions s ON s.id = e.submission_id WHERE s.invite_id = $1 LIMIT 1`, [inviteId]);
  expect((await api.patch(`criterion-scores/${s.id}/override`, { data: { score: 2, reason: tag('override') } })).ok()).toBeTruthy();
  expect((await api.patch(`invites/${inviteId}/decision`, { data: { status: 'reject', reason: tag('reject') } })).ok()).toBeTruthy();

  // Every recruiter page that shows those fields.
  await loginContext(page.context(), email);
  await page.goto('/jobs');
  await expect(page.getByText(`title:${SHORT_XSS}`).filter({ visible: true }).first()).toBeVisible();
  await page.goto(`/jobs/${job.id}`);
  await expect(page.getByText(tag('description'))).toBeVisible();
  await expect(page.getByLabel('Task title')).toHaveValue(tag('tasktitle'));
  await expect(page.getByRole('cell', { name: tag('candidatename') }).first()).toBeVisible();
  await page.goto(`/jobs/${job.id}/results`);
  // Show names: the box ticks once the server has recorded the reveal, so click and wait.
  const showNames = page.getByRole('checkbox', { name: /Show candidate names/ });
  await showNames.click();
  await expect(showNames).toBeChecked();
  await expect(page.getByText(tag('candidatename')).first()).toBeVisible();
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.locator('pre.answer')).toHaveText(tag('answer'));
  await expect(page.getByText(`c0:${SHORT_XSS}`).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(tag('override')).first()).toBeVisible();
  await expect(page.getByText(tag('reject')).first()).toBeVisible();

  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
  expect(await page.locator('main script, main img[src="x"], main svg[onload]').count()).toBe(0);
  expect(dialogs).toEqual([]);
});
