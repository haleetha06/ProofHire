// Tests for PR #2 (hardening): grading throughput and a limit shared by every API server.
import { app, request, resetDb, pool, newRecruiter, createApprovedJob, createInvite, settle, closeDb } from './helpers';
import { setLlmForTests } from '../src/llm';
import { config } from '../src/config';
import { kickEvaluation, processEvaluation, resetThrottle, sweepEvaluations } from '../src/evaluation/store';

beforeEach(async () => { await resetDb(); resetThrottle(); });
afterEach(() => setLlmForTests(null));
afterAll(closeDb);

async function submitCohort(n: number) {
  const { auth } = await newRecruiter();
  const jobId = await createApprovedJob(auth);
  for (let i = 0; i < n; i++) {
    const { token } = await createInvite(auth, jobId);
    await request(app).post(`/public/a/${token}/start`);
    await request(app).post(`/public/a/${token}/submit`).send({ answer: `Candidate ${i}: I would add a cache and load tests.` });
  }
  await settle();
  return { auth, jobId };
}

/** Puts every evaluation back to pending, as if they had all been re-queued after a provider outage. */
async function requeueAll() {
  await pool.query('DELETE FROM criterion_scores');
  await pool.query(`UPDATE evaluations SET status = 'pending', ai_total = NULL, completed_at = NULL`);
}
const countByStatus = async () =>
  (await pool.query(`SELECT status, count(*)::int AS n FROM evaluations GROUP BY status ORDER BY status`)).rows;

describe('B3: a grading backlog drains quickly', () => {
  it('one sweep queues the whole backlog (it used to take 25 a minute)', async () => {
    await submitCohort(60);
    await requeueAll();
    await sweepEvaluations();
    await settle();
    expect(await countByStatus()).toEqual([{ status: 'completed', n: 60 }]);
  });

  it('workers pull the next waiting job as soon as they finish, without waiting for a sweep', async () => {
    await submitCohort(20);
    await requeueAll();
    const first = (await pool.query('SELECT submission_id FROM evaluations ORDER BY created_at LIMIT 1')).rows[0].submission_id;
    kickEvaluation(first); // only one job is started explicitly
    await settle();
    expect(await countByStatus()).toEqual([{ status: 'completed', n: 20 }]);
  });

  it('repeated sweeps never queue the same evaluation twice', async () => {
    await submitCohort(5);
    await requeueAll();
    await Promise.all([sweepEvaluations(), sweepEvaluations(), sweepEvaluations()]);
    await settle();
    const { rows } = await pool.query('SELECT attempts FROM evaluations');
    expect(rows.every((r) => r.attempts === 2)).toBe(true); // 1 original + exactly 1 re-run each
  });
});

describe('B4: EVAL_CONCURRENCY is a limit across ALL API servers, not per server', () => {
  it('a server does not start an evaluation while other servers already run the maximum', async () => {
    await submitCohort(config.evalConcurrency + 1);
    await requeueAll();
    // Simulate other servers: mark EVAL_CONCURRENCY evaluations as running right now.
    await pool.query(
      `UPDATE evaluations SET status = 'running', started_at = now()
        WHERE id IN (SELECT id FROM evaluations ORDER BY created_at LIMIT $1)`,
      [config.evalConcurrency],
    );
    const waiting = (await pool.query(`SELECT submission_id FROM evaluations WHERE status = 'pending'`)).rows[0].submission_id;
    expect(await processEvaluation(waiting)).toBe('deferred');
    expect((await pool.query('SELECT status FROM evaluations WHERE submission_id = $1', [waiting])).rows[0].status).toBe('pending');

    // The other servers finish: now it runs.
    await pool.query(`UPDATE evaluations SET status = 'completed' WHERE status = 'running'`);
    expect(await processEvaluation(waiting)).toBe('completed');
  });

  it('crashed servers\' stale "running" rows do not block the limit forever', async () => {
    await submitCohort(config.evalConcurrency + 1);
    await requeueAll();
    await pool.query(
      `UPDATE evaluations SET status = 'running', started_at = now() - interval '1 hour'
        WHERE id IN (SELECT id FROM evaluations ORDER BY created_at LIMIT $1)`,
      [config.evalConcurrency],
    );
    const waiting = (await pool.query(`SELECT submission_id FROM evaluations WHERE status = 'pending'`)).rows[0].submission_id;
    expect(await processEvaluation(waiting)).toBe('completed');
  });

  it('two "servers" claiming at the same moment never exceed the shared limit', async () => {
    await submitCohort(12);
    await requeueAll();
    const ids = (await pool.query('SELECT submission_id FROM evaluations')).rows.map((r) => r.submission_id);
    let running = 0;
    let peak = 0;
    const { MockProvider } = await import('../src/llm/mock');
    const mock = new MockProvider();
    setLlmForTests({
      model: 'counting',
      complete: async (req) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 30));
        running--;
        return mock.complete(req);
      },
    });
    // Bypass this process's in-memory throttle: call processEvaluation directly, all at once, like 12 servers would.
    const outcomes = await Promise.all(ids.map((id) => processEvaluation(id)));
    expect(peak).toBeLessThanOrEqual(config.evalConcurrency);
    // The rule is "never more than the limit at once". Claims that arrive after earlier ones finish may also run.
    const completed = outcomes.filter((o) => o === 'completed').length;
    expect(completed).toBeGreaterThanOrEqual(config.evalConcurrency);
    expect(completed + outcomes.filter((o) => o === 'deferred').length).toBe(12);
  });
});
