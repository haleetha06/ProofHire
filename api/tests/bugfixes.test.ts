// Regression tests for the 2027-01 bug-fix round (migration 007).
import express from 'express';
import {
  app, request, resetDb, pool, newRecruiter, createApprovedJob, createInvite, createEvaluatedSubmission, settle, closeDb,
} from './helpers';
import { setLlmForTests } from '../src/llm';
import { MockProvider } from '../src/llm/mock';
import { LlmRequest } from '../src/llm/types';
import { drainEvaluations, processEvaluation, resumeEvaluations, sweepEvaluations } from '../src/evaluation/store';
import { authRateLimiters } from '../src/routes/auth';
import { inviteEmail } from '../src/email';
import { config } from '../src/config';

beforeEach(resetDb);
afterEach(() => setLlmForTests(null));
afterAll(closeDb);

/** A submitted, graded answer. Call ungradeAll() to put its evaluation back in the queue. */
async function pendingSubmission(auth: string, jobId?: string) {
  const inv = await createInvite(auth, jobId);
  await request(app).post(`/public/a/${inv.token}/start`).expect(200);
  await request(app).post(`/public/a/${inv.token}/submit`).send({ answer: 'I would write tests first.' }).expect(201);
  await settle();
  const sub = (await pool.query('SELECT s.id FROM submissions s WHERE s.invite_id = $1', [inv.inviteId])).rows[0].id;

  return { ...inv, submissionId: sub as string };
}

/** Undo all grading so far: scores are only ever written when an evaluation completes, so a re-queued row has none. */
async function ungradeAll() {
  await settle();
  await pool.query('DELETE FROM criterion_scores');
  await pool.query(`UPDATE evaluations SET status = 'pending', ai_total = NULL, completed_at = NULL`);
}

describe('evaluation leases: a crashed server no longer blocks grading for 15 minutes', () => {
  it('running rows whose lease ran out do not count against the cap, and the sweep re-queues them', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const subs = [];
    for (let i = 0; i < config.evalConcurrency + 1; i++) subs.push(await pendingSubmission(auth, jobId));
    await ungradeAll();
    // Every slot is "held" by a worker that died 3 minutes ago (started recently, lease expired).
    const dead = subs.slice(0, config.evalConcurrency).map((s) => s.submissionId);
    await pool.query(
      `UPDATE evaluations SET status = 'running', started_at = now() - interval '3 minutes',
              lease_until = now() - interval '1 minute' WHERE submission_id = ANY($1)`,
      [dead],
    );
    const last = subs[subs.length - 1].submissionId;
    await pool.query(`UPDATE evaluations SET status = 'pending' WHERE submission_id = $1`, [last]);
    expect(await processEvaluation(last)).toBe('completed'); // before: 'deferred' for up to 15 minutes

    await sweepEvaluations();
    await settle();
    const { rows } = await pool.query(`SELECT status FROM evaluations WHERE submission_id = ANY($1)`, [dead]);
    expect(rows.map((r) => r.status)).toEqual(dead.map(() => 'completed'));
  });

  it('a live lease still counts, so the global cap holds', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const subs = [];
    for (let i = 0; i < config.evalConcurrency + 1; i++) subs.push(await pendingSubmission(auth, jobId));
    await ungradeAll();
    await pool.query(
      `UPDATE evaluations SET status = 'running', started_at = now(), lease_until = now() + interval '2 minutes'
        WHERE submission_id = ANY($1)`,
      [subs.slice(0, config.evalConcurrency).map((s) => s.submissionId)],
    );
    const last = subs[subs.length - 1].submissionId;
    await pool.query(`UPDATE evaluations SET status = 'pending' WHERE submission_id = $1`, [last]);
    expect(await processEvaluation(last)).toBe('deferred');
  });

  it('a claim is released (not stuck running) when loading the answer fails', async () => {
    const { auth } = await newRecruiter();
    const { submissionId } = await pendingSubmission(auth);
    await ungradeAll();
    // Fail only the query that loads the task + answer.
    const origQuery = pool.query.bind(pool);
    const stub = jest.spyOn(pool, 'query').mockImplementation(((text: unknown, ...rest: any[]) => {
      if (typeof text === 'string' && text.includes('SELECT s.answer_text')) return Promise.reject(new Error('db blip'));
      return (origQuery as any)(text, ...rest);
    }) as any);
    await expect(processEvaluation(submissionId)).rejects.toThrow('db blip');
    stub.mockRestore();
    const { rows } = await pool.query('SELECT status, lease_until FROM evaluations');
    expect(rows[0]).toEqual({ status: 'pending', lease_until: null });
  });
});

describe('graceful shutdown hands unfinished work back', () => {
  it('a grading that outlives the grace period goes back to pending for another server', async () => {
    const { auth } = await newRecruiter();
    const inv = await createInvite(auth);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const mock = new MockProvider();
    setLlmForTests({ model: 'slow', complete: async (req) => { await gate; return mock.complete(req); } });
    await request(app).post(`/public/a/${inv.token}/start`).expect(200);
    await request(app).post(`/public/a/${inv.token}/submit`).send({ answer: 'I would write tests first.' }).expect(201);
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('running');

    await drainEvaluations(50);
    expect((await pool.query('SELECT status, lease_until FROM evaluations')).rows[0]).toEqual({ status: 'pending', lease_until: null });
    release();
    await settle();
    resumeEvaluations();
    // The late reply from the old worker was discarded: it no longer held the claim.
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('pending');
    expect((await pool.query('SELECT count(*)::int AS n FROM criterion_scores')).rows[0].n).toBe(0);
  });
});

describe('the model that actually graded is stored', () => {
  it('keeps the requested model and the served (fallback) model separately', async () => {
    const mock = new MockProvider();
    setLlmForTests({
      model: 'claude-opus-5-5',
      complete: async (req: LlmRequest) => ({ text: await mock.complete(req), servedModel: 'claude-fallback-x' }),
    });
    const { auth } = await newRecruiter();
    const { jobId } = await createEvaluatedSubmission(auth, 'I would write tests first, then refactor.');
    const res = await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth).expect(200);
    expect(res.body.results[0].evaluation.model).toBe('claude-fallback-x');
    expect(res.body.results[0].evaluation.requested_model).toBe('claude-opus-5-5');
    const a = await request(app).get(`/jobs/${jobId}/assessment`).set('Authorization', auth).expect(200);
    expect(a.body.model).toBe('claude-fallback-x');
  });
});

describe('blind review is enforced by the server', () => {
  it('results carry no names or emails, only a pseudonym', async () => {
    const { auth } = await newRecruiter();
    const { jobId } = await createEvaluatedSubmission(auth, 'I would write tests first.');
    const res = await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth).expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(/Casey|casey@example\.com/);
    expect(res.body.results[0].alias).toMatch(/^Candidate [0-9A-F]{6}$/);
  });

  it('revealing names returns them and is written to the audit log', async () => {
    const { auth } = await newRecruiter();
    const { jobId, inviteId } = await createEvaluatedSubmission(auth, 'I would write tests first.');
    const res = await request(app).post(`/jobs/${jobId}/reveal-names`).set('Authorization', auth).expect(200);
    expect(res.body[inviteId]).toEqual({ name: 'Casey Candidate', email: 'casey@example.com' });
    const audit = await request(app).get(`/jobs/${jobId}/audit`).set('Authorization', auth).expect(200);
    expect(audit.body.map((e: { action: string }) => e.action)).toContain('names_revealed');
  });

  it("another recruiter cannot reveal names for someone else's job", async () => {
    const a = await newRecruiter();
    const b = await newRecruiter();
    const { jobId } = await createEvaluatedSubmission(a.auth, 'I would write tests first.');
    const res = await request(app).post(`/jobs/${jobId}/reveal-names`).set('Authorization', b.auth);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/Casey/);
  });
});

describe('ties share a rank', () => {
  it('equal totals get the same rank and are marked tied; the next rank skips ("1, 1, 3")', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const same = 'I would write tests first, then measure latency before and after the change.';
    await createEvaluatedSubmission(auth, same, jobId);
    await createEvaluatedSubmission(auth, same, jobId);
    await createEvaluatedSubmission(auth, 'Short.', jobId);
    const res = await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth).expect(200);
    const ranked = res.body.results.filter((r: any) => r.ranking_status === 'ranked');
    const totals = ranked.map((r: any) => r.evaluation.adjusted_total);
    // Sanity: the two identical answers got identical totals from the mock grader.
    expect(totals[0]).toBe(totals[1]);
    expect(ranked.slice(0, 2).map((r: any) => [r.rank, r.tied])).toEqual([[1, true], [1, true]]);
    if (ranked[2] && totals[2] !== totals[0]) expect([ranked[2].rank, ranked[2].tied]).toEqual([3, false]);
  });
});

describe('decisions: a reject needs a reason', () => {
  it('refuses a reject without a reason, accepts one with a reason and audits it', async () => {
    const { auth } = await newRecruiter();
    const { jobId, inviteId } = await createEvaluatedSubmission(auth, 'I would write tests first.');
    const bad = await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'reject' });
    expect(bad.status).toBe(400);
    expect((await pool.query('SELECT final_status FROM invites')).rows[0].final_status).toBeNull();

    const ok = await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth)
      .send({ status: 'reject', reason: 'Did not address the caching requirement' }).expect(200);
    expect(ok.body.decision_reason).toBe('Did not address the caching requirement');
    const audit = await request(app).get(`/jobs/${jobId}/audit`).set('Authorization', auth).expect(200);
    const ev = audit.body.find((e: { action: string }) => e.action === 'decision');
    expect(ev.reason).toBe('Did not address the caching requirement');
    const results = await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth).expect(200);
    expect(results.body.results[0].decision_reason).toBe('Did not address the caching requirement');
  });

  it('advance and hold still work without a reason', async () => {
    const { auth } = await newRecruiter();
    const { inviteId } = await createEvaluatedSubmission(auth, 'I would write tests first.');
    await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'hold' }).expect(200);
    await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'advance' }).expect(200);
  });
});

describe('overrides can be undone', () => {
  it('clears the override with a reason, and the history keeps both steps', async () => {
    const { auth } = await newRecruiter();
    const { jobId, criterionId } = await createEvaluatedSubmission(auth, 'I would write tests first.');
    await request(app).patch(`/criterion-scores/${criterionId}/override`).set('Authorization', auth)
      .send({ score: 5, reason: 'Clicked the wrong candidate' }).expect(200);
    await request(app).delete(`/criterion-scores/${criterionId}/override`).set('Authorization', auth)
      .send({}).expect(400); // a reason is required
    const res = await request(app).delete(`/criterion-scores/${criterionId}/override`).set('Authorization', auth)
      .send({ reason: 'Undo: that override was a mistake' }).expect(200);
    expect(res.body.override_score).toBeNull();
    await request(app).delete(`/criterion-scores/${criterionId}/override`).set('Authorization', auth)
      .send({ reason: 'Undo again' }).expect(409);
    const audit = await request(app).get(`/jobs/${jobId}/audit`).set('Authorization', auth).expect(200);
    const overrides = audit.body.filter((e: { action: string }) => e.action === 'score_override');
    expect(overrides.map((e: any) => e.after_value.override_score)).toEqual([5, null]);
  });

  it("another recruiter cannot undo someone else's override", async () => {
    const a = await newRecruiter();
    const b = await newRecruiter();
    const { criterionId } = await createEvaluatedSubmission(a.auth, 'I would write tests first.');
    await request(app).patch(`/criterion-scores/${criterionId}/override`).set('Authorization', a.auth)
      .send({ score: 5, reason: 'Confirmed in the call' }).expect(200);
    await request(app).delete(`/criterion-scores/${criterionId}/override`).set('Authorization', b.auth)
      .send({ reason: 'Trying to undo' }).expect(404);
  });
});

describe('retry explains why it refused', () => {
  it('says "queued" for a pending evaluation instead of "in progress"', async () => {
    const { auth } = await newRecruiter();
    const { submissionId } = await pendingSubmission(auth);
    await ungradeAll();
    const res = await request(app).post(`/submissions/${submissionId}/evaluate`).set('Authorization', auth);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Evaluation is already queued');
  });
});

describe('logout ends every session', () => {
  it('a bearer token stops working after its recruiter logs out', async () => {
    const { auth } = await newRecruiter();
    await request(app).get('/jobs').set('Authorization', auth).expect(200);
    await request(app).post('/auth/logout').set('Authorization', auth).expect(204);
    await request(app).get('/jobs').set('Authorization', auth).expect(401);
  });

  it('logging in again after logout gives a working session', async () => {
    const { auth, email } = await newRecruiter();
    await request(app).post('/auth/logout').set('Authorization', auth).expect(204);
    const login = await request(app).post('/auth/login?mode=bearer').send({ email, password: 'password123' }).expect(200);
    await request(app).get('/jobs').set('Authorization', `Bearer ${login.body.token}`).expect(200);
  });

  it('a cookie logout without the CSRF header does not revoke sessions (no forced logout from other sites)', async () => {
    const { email } = await newRecruiter();
    const login = await request(app).post('/auth/login').send({ email, password: 'password123' }).expect(200);
    const cookie = login.headers['set-cookie'];
    await request(app).post('/auth/logout').set('Cookie', cookie).expect(204);
    await request(app).get('/jobs').set('Cookie', cookie).expect(200);
  });
});

describe('login limits: a stranger cannot lock the real recruiter out', () => {
  function limitedApp() {
    const a = express();
    a.set('trust proxy', true);
    a.use(express.json());
    a.use(...authRateLimiters({ failuresPerAccount: 3, failuresPerAccountAnywhere: 10, perIp: 1000 }));
    a.post('/login', (req, res) => {
      if (req.body.password === 'right') res.json({ ok: true });
      else res.status(401).json({ error: 'Invalid email or password' });
    });
    return a;
  }

  it('failed attempts from one address do not block the same account from another address', async () => {
    const a = limitedApp();
    const from = (ip: string, password: string) =>
      request(a).post('/login').set('X-Forwarded-For', ip).send({ email: 'boss@firm.dev', password });
    for (let i = 0; i < 3; i++) await from('203.0.113.9', 'wrong').expect(401);
    await from('203.0.113.9', 'wrong').expect(429); // the attacker is locked out
    await from('198.51.100.4', 'right').expect(200); // the real recruiter is not
  });

  it('the account-wide cap still stops guessing spread over many addresses', async () => {
    const a = limitedApp();
    for (let i = 0; i < 10; i++) {
      await request(a).post('/login').set('X-Forwarded-For', `203.0.113.${i}`).send({ email: 'boss@firm.dev', password: 'x' }).expect(401);
    }
    await request(a).post('/login').set('X-Forwarded-For', '203.0.113.200').send({ email: 'boss@firm.dev', password: 'x' }).expect(429);
  });
});

describe('invite email promises only what the app does', () => {
  it('states the real autosave interval', () => {
    const m = inviteEmail({ name: 'Ana', jobTitle: 'Backend', link: 'https://x/a/t', minutes: 60, expiresAt: null });
    expect(m.text).not.toMatch(/saves as you go/);
    expect(m.text).toMatch(/every 30 seconds/);
  });
});
