import { app, request, resetDb, pool, newRecruiter, createApprovedJob, createEvaluatedSubmission, createInvite, settle, closeDb } from './helpers';
import { setLlmForTests } from '../src/llm';

beforeEach(resetDb);
afterEach(() => setLlmForTests(null));
afterAll(closeDb);

const SHORT = 'I would write tests.';
const LONG = Array.from({ length: 40 }, (_, i) => `Step ${i}: I would design, build and test the feature carefully.`).join(' ');

describe('results, override, decision', () => {
  it('ranks by AI score, labels as decision support, and never sets a final status automatically', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    await createEvaluatedSubmission(auth, SHORT, jobId);
    await createEvaluatedSubmission(auth, LONG, jobId);

    const res = await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.label).toMatch(/Decision support/);
    const totals = res.body.results.map((r: any) => r.evaluation.ai_total);
    expect(totals[0]).toBeGreaterThan(totals[1]);
    expect(res.body.results.map((r: any) => r.rank)).toEqual([1, 2]);
    expect(res.body.results.every((r: any) => r.final_status === null)).toBe(true);
    expect(res.body.results[0].criteria[0].evidence.length).toBeGreaterThan(0);
  });

  it('override requires a reason and updates the adjusted total but not the AI total', async () => {
    const { auth } = await newRecruiter();
    const { jobId, criterionId } = await createEvaluatedSubmission(auth, SHORT);
    const url = `/criterion-scores/${criterionId}/override`;

    expect((await request(app).patch(url).set('Authorization', auth).send({ score: 5 })).status).toBe(400);
    expect((await request(app).patch(url).set('Authorization', auth).send({ score: 5, reason: '   ' })).status).toBe(400);
    expect((await request(app).patch(url).set('Authorization', auth).send({ score: 7, reason: 'great answer' })).status).toBe(400);

    const before = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results[0];
    const ok = await request(app).patch(url).set('Authorization', auth)
      .send({ score: 5, reason: 'Strong approach confirmed in follow-up call' });
    expect(ok.status).toBe(200);
    const after = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results[0];
    expect(after.evaluation.ai_total).toBe(before.evaluation.ai_total);
    expect(after.evaluation.adjusted_total).toBeGreaterThan(before.evaluation.adjusted_total);
    expect(after.criteria.find((c: any) => c.id === criterionId).override_reason).toMatch(/Strong approach/);
  });

  it('DB rejects an override without a reason even if the API check were bypassed', async () => {
    const { auth } = await newRecruiter();
    const { criterionId } = await createEvaluatedSubmission(auth, SHORT);
    await expect(pool.query('UPDATE criterion_scores SET override_score = 5 WHERE id = $1', [criterionId]))
      .rejects.toMatchObject({ code: '23514' });
  });

  it('recruiter sets the final decision; invalid values are rejected', async () => {
    const { auth } = await newRecruiter();
    const { inviteId, jobId } = await createEvaluatedSubmission(auth, SHORT);
    const url = `/invites/${inviteId}/decision`;
    expect((await request(app).patch(url).set('Authorization', auth).send({ status: 'auto-reject' })).status).toBe(400);
    expect((await request(app).patch(url).set('Authorization', auth).send({ status: 'advance' })).status).toBe(200);
    const results = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results;
    expect(results[0].final_status).toBe('advance');
  });

  it('failed evaluations can be retried; completed ones cannot be overwritten', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const inv = await createInvite(auth, jobId);
    setLlmForTests({ model: 'down', complete: async () => { throw new Error('outage'); } });
    await request(app).post(`/public/a/${inv.token}/start`);
    await request(app).post(`/public/a/${inv.token}/submit`).send({ answer: SHORT }).expect(201);
    await settle();
    const sub = (await pool.query('SELECT id FROM submissions')).rows[0].id;

    const failed = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results[0];
    expect(failed.evaluation.status).toBe('failed');

    setLlmForTests(null); // provider is back
    const retry = await request(app).post(`/submissions/${sub}/evaluate`).set('Authorization', auth);
    expect(retry.status).toBe(202); // queued; the recruiter's request doesn't wait for the LLM
    await settle();
    const done = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results[0];
    expect(done.evaluation.status).toBe('completed');
    expect(done.evaluation.attempts).toBe(2);
    expect((await request(app).post(`/submissions/${sub}/evaluate`).set('Authorization', auth)).status).toBe(409);
  });
});
