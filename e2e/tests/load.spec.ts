// Load: 50 candidates saving and submitting at the same time, with nothing lost, duplicated or mixed up.
// This runs at the HTTP level (through the website's /api proxy, like the browser does), not with 50 browsers.
import { test, expect, request as pwRequest } from '@playwright/test';
import { newRecruiter, approvedJob, invite, inviteIdFor, db } from './helpers';
import { E2E } from './env';

const CANDIDATES = 50;
const DRAFTS = 5;

test('50 candidates save and submit at once: nothing lost, duplicated or mixed up', async ({}, info) => {
  test.skip(info.project.name !== 'chromium', 'server load: one project is enough');
  test.setTimeout(240_000);

  // Two recruiters, two jobs, candidates split between them, so a mix-up across jobs would show too.
  const r1 = await newRecruiter('load1');
  const r2 = await newRecruiter('load2');
  const jobs = [await approvedJob(r1.api), await approvedJob(r2.api)];
  const people = await Promise.all(Array.from({ length: CANDIDATES }, async (_, i) => {
    const owner = i % 2 ? r2 : r1;
    const { token } = await invite(owner.api, jobs[i % 2], `Load Candidate ${i}`);
    return { i, token, job: jobs[i % 2], marker: `CANDIDATE-${String(i).padStart(2, '0')}-${token.slice(0, 6)}` };
  }));

  const timings: number[] = [];
  const failures: string[] = [];
  const timed = async <T>(label: string, fn: () => Promise<T>) => {
    const t0 = Date.now();
    try { return await fn(); } catch (e) { failures.push(`${label}: ${(e as Error).message}`); throw e; } finally { timings.push(Date.now() - t0); }
  };

  const doubleSubmits: number[][] = [];
  await Promise.all(people.map(async (p) => {
    const c = await pwRequest.newContext({ baseURL: `${E2E.web}/api/` });
    const start = await timed(`start ${p.i}`, () => c.post(`public/a/${p.token}/start`));
    expect(start.status(), `start ${p.i}`).toBe(200);
    for (let d = 1; d <= DRAFTS; d++) {
      const res = await timed(`draft ${p.i}.${d}`, () => c.put(`public/a/${p.token}/draft`, { data: { text: `${p.marker} draft ${d}. More text for draft ${d}.` } }));
      expect(res.ok(), `draft ${p.i}.${d}: ${res.status()}`).toBeTruthy();
    }
    // A double click on Submit: two requests at the same moment.
    const answer = `${p.marker} final answer. The rest of candidate ${p.i}'s reasoning goes here.`;
    const both = await Promise.all([0, 1].map(() => timed(`submit ${p.i}`, () => c.post(`public/a/${p.token}/submit`, { data: { answer } }))));
    doubleSubmits.push(both.map((r) => r.status()));
    await c.dispose();
  }));

  // Every candidate has exactly one submission, with their own final text, and their own last draft.
  for (const p of people) {
    const id = await inviteIdFor(p.token);
    const subs = await db<{ answer_text: string }>('SELECT answer_text FROM submissions WHERE invite_id = $1', [id]);
    expect(subs, `candidate ${p.i} submissions`).toHaveLength(1);
    expect(subs[0].answer_text).toBe(`${p.marker} final answer. The rest of candidate ${p.i}'s reasoning goes here.`);
    const [inv] = await db<{ draft_text: string; job: string }>(
      'SELECT i.draft_text, a.job_id AS job FROM invites i JOIN assessments a ON a.id = i.assessment_id WHERE i.id = $1', [id]);
    expect(inv.draft_text).toContain(p.marker);
    expect(inv.job).toBe(p.job);
  }
  // Each double submit: one success; the other is refused, not a second row and not a server error.
  for (const [a, b] of doubleSubmits) {
    expect([a, b].filter((s) => s >= 200 && s < 300), `double submit statuses ${a}, ${b}`).toHaveLength(1);
    expect(Math.max(a, b), `double submit statuses ${a}, ${b}`).toBeLessThan(500);
  }

  // All 50 get graded (mock AI), each evaluation quotes its own candidate's answer, never someone else's.
  await expect.poll(async () => (await db<{ n: string }>(
    `SELECT count(*)::text n FROM evaluations e JOIN submissions s ON s.id = e.submission_id JOIN invites i ON i.id = s.invite_id
      JOIN assessments a ON a.id = i.assessment_id WHERE a.job_id = ANY($1) AND e.status IN ('completed', 'failed')`, [jobs]))[0].n,
  { timeout: 120_000, intervals: [1000] }).toBe(String(CANDIDATES));
  const graded = await db<{ answer_text: string; status: string; evidence: string }>(
    `SELECT s.answer_text, e.status, (SELECT string_agg(cs.evidence::text, ' ') FROM criterion_scores cs WHERE cs.evaluation_id = e.id) evidence
       FROM evaluations e JOIN submissions s ON s.id = e.submission_id JOIN invites i ON i.id = s.invite_id
       JOIN assessments a ON a.id = i.assessment_id WHERE a.job_id = ANY($1)`, [jobs]);
  expect(graded.filter((g) => g.status !== 'completed'), 'failed evaluations').toEqual([]);
  for (const g of graded) {
    const own = g.answer_text.match(/CANDIDATE-\d\d-[\w-]{6}/)![0];
    for (const other of (g.evidence.match(/CANDIDATE-\d\d-[\w-]{6}/g) ?? [])) expect(other, 'evidence quotes another candidate').toBe(own);
  }
  // Each recruiter sees exactly their 25, no more.
  for (const [r, job] of [[r1, jobs[0]], [r2, jobs[1]]] as const) {
    const res = await (await r.api.get(`jobs/${job}/results`)).json();
    expect(res.results).toHaveLength(CANDIDATES / 2);
  }

  timings.sort((a, b) => a - b);
  const pct = (q: number) => timings[Math.min(timings.length - 1, Math.floor(q * timings.length))];
  const summary = `${timings.length} requests; p50 ${pct(0.5)} ms, p95 ${pct(0.95)} ms, max ${timings.at(-1)} ms; ` +
    `double-submit statuses: ${[...new Set(doubleSubmits.map((d) => d.slice().sort().join('+')))].join(', ')}; failures: ${failures.length}`;
  console.log(`LOAD ${summary}`);
  await info.attach('load-summary.txt', { body: summary, contentType: 'text/plain' });
  expect(failures).toEqual([]);
});
