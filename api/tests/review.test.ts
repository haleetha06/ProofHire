// Regression tests for the issues found in code review of branch fix/fairness-and-reliability.
// (Verifier fixes 1, 2 and 5 are covered in fixes.test.ts next to the earlier bug 2 / bug 8 tests.)
import express from 'express';
import {
  app, request, resetDb, pool, newRecruiter, createApprovedJob, createInvite, settle, closeDb,
} from './helpers';
import { setLlmForTests } from '../src/llm';
import { MockProvider } from '../src/llm/mock';
import { userText } from '../src/llm/types';
import { publicRateLimiters } from '../src/routes/candidate';
import { parseTrustProxy } from '../src/config';
import { config } from '../src/config';
import { MAX_TRANSIENT_ATTEMPTS, resetThrottle, sweepEvaluations } from '../src/evaluation/store';
import * as store from '../src/evaluation/store';

beforeEach(async () => { await resetDb(); resetThrottle(); });
afterEach(() => setLlmForTests(null));
afterAll(closeDb);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A provider error shaped like the Anthropic SDK's RateLimitError. */
function providerError(status: number) {
  return Object.assign(new Error(`${status} from provider`), { status });
}

/** Starts and submits `n` candidates on one job; returns once every submit has been answered. */
async function submitCohort(n: number) {
  const { auth } = await newRecruiter();
  const jobId = await createApprovedJob(auth);
  for (let i = 0; i < n; i++) {
    const { token } = await createInvite(auth, jobId);
    await request(app).post(`/public/a/${token}/start`);
    const res = await request(app).post(`/public/a/${token}/submit`).send({ answer: `Candidate ${i}: I would add a cache and load tests.` });
    expect(res.status).toBe(201);
  }
  return { auth, jobId };
}


/** Skips the per-answer retry backoff, as if its wait had passed (tests check the retry logic, not the clock). */
async function dueNow() {
  await pool.query('UPDATE evaluations SET next_attempt_at = NULL');
}

describe('review 3: candidate rate limits are per invite link, and submit is never blocked', () => {
  // A small app with tight limits, so the behaviour is visible without sending thousands of requests.
  function limitedApp(perTokenPerMin: number, perIpPerMin: number) {
    const a = express();
    a.use(...publicRateLimiters({ perTokenPerMin, perIpPerMin }));
    a.put('/a/:token/draft', (_req, res) => { res.sendStatus(204); });
    a.post('/a/:token/submit', (_req, res) => { res.sendStatus(201); });
    return a;
  }
  const token = (i: number) => `token-${String(i).padStart(30, '0')}`;

  it('70 candidates behind ONE shared IP can all autosave (the old per-IP limit blocked them)', async () => {
    const a = limitedApp(5, 1000);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 70; i++) {
        const res = await request(a).put(`/a/${token(i)}/draft`).send({ text: 'x' });
        expect(res.status).toBe(204);
      }
    }
  });

  it('one link that spams drafts is limited, without affecting anyone else', async () => {
    const a = limitedApp(5, 1000);
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await request(a).put(`/a/${token(1)}/draft`)).status);
    expect(codes.slice(0, 5)).toEqual([204, 204, 204, 204, 204]);
    expect(codes.slice(5)).toEqual([429, 429]);
    expect((await request(a).put(`/a/${token(2)}/draft`)).status).toBe(204);
  });

  it('submit still works when that link (and the IP) are over their limits', async () => {
    const a = limitedApp(1, 2);
    await request(a).put(`/a/${token(1)}/draft`);
    await request(a).put(`/a/${token(1)}/draft`);
    expect((await request(a).put(`/a/${token(1)}/draft`)).status).toBe(429);
    expect((await request(a).post(`/a/${token(1)}/submit`)).status).toBe(201);
  });
});

describe('review 7: TRUST_PROXY only accepts a hop count', () => {
  it.each([[undefined, false], ['', false], ['false', false], ['0', false], ['1', 1], [' 2 ', 2]])(
    'parses %p as %p', (raw, expected) => expect(parseTrustProxy(raw as string | undefined)).toBe(expected),
  );
  it('rejects "true", which would let any client spoof its IP past the login rate limit', () => {
    expect(() => parseTrustProxy('true')).toThrow(/spoof/);
    expect(() => parseTrustProxy('TRUE')).toThrow(/spoof/);
  });
  it.each(['yes', '-1', '1.5', '99'])('rejects %p', (raw) => expect(() => parseTrustProxy(raw)).toThrow());
});

describe('review 6: AI evaluations are throttled and survive provider rate limits', () => {
  it(`never runs more than EVAL_CONCURRENCY (${config.evalConcurrency}) evaluations at once`, async () => {
    const mock = new MockProvider();
    let running = 0;
    let peak = 0;
    setLlmForTests({
      model: 'slow',
      complete: async (req) => {
        if (req.purpose === 'evaluate_submission') {
          running++;
          peak = Math.max(peak, running);
          await sleep(40);
          running--;
        }
        return mock.complete(req);
      },
    });
    await submitCohort(12);
    await settle();
    expect(peak).toBeLessThanOrEqual(config.evalConcurrency);
    expect(peak).toBeGreaterThan(1); // still parallel, just bounded
    expect(store.peakConcurrency).toBeLessThanOrEqual(config.evalConcurrency);
    const { rows } = await pool.query(`SELECT status, count(*)::int AS n FROM evaluations GROUP BY status`);
    expect(rows).toEqual([{ status: 'completed', n: 12 }]);
  });

  it('a provider 429 puts the evaluation back in the queue instead of failing it', async () => {
    let calls = 0;
    const mock = new MockProvider();
    setLlmForTests({
      model: 'busy',
      complete: async (req) => {
        if (req.purpose === 'evaluate_submission' && ++calls === 1) throw providerError(429);
        return mock.complete(req);
      },
    });
    await submitCohort(1);
    await settle();
    expect((await pool.query('SELECT status, error FROM evaluations')).rows[0]).toEqual({ status: 'pending', error: null });

    await dueNow(); await sweepEvaluations(); // the minute-by-minute sweep picks it up again
    await settle();
    expect((await pool.query('SELECT status, attempts FROM evaluations')).rows[0]).toEqual({ status: 'completed', attempts: 2 });
  });

  it.each([529, 503])('treats %p (overloaded / unavailable) as temporary too', async (status) => {
    setLlmForTests({
      model: 'busy',
      complete: async (req) => {
        if (req.purpose === 'evaluate_submission') throw providerError(status);
        return new MockProvider().complete(req);
      },
    });
    await submitCohort(1);
    await settle();
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('pending');
  });

  it(`gives up after ${MAX_TRANSIENT_ATTEMPTS} attempts so the recruiter sees it (no infinite retry)`, async () => {
    setLlmForTests({
      model: 'always-busy',
      complete: async (req) => {
        if (req.purpose === 'evaluate_submission') throw providerError(429);
        return new MockProvider().complete(req);
      },
    });
    await submitCohort(1);
    await settle();
    for (let i = 1; i < MAX_TRANSIENT_ATTEMPTS; i++) {
      await dueNow(); await sweepEvaluations();
      await settle();
    }
    expect((await pool.query('SELECT status, attempts FROM evaluations')).rows[0]).toEqual({
      status: 'failed', attempts: MAX_TRANSIENT_ATTEMPTS,
    });
  });

  it('found after review (B1): a recruiter Retry gets a fresh set of tries, not an instant failure', async () => {
    // Fails with 429 for the first MAX_TRANSIENT_ATTEMPTS + 2 calls, then the provider recovers.
    const mock = new MockProvider();
    let calls = 0;
    setLlmForTests({
      model: 'busy-then-ok',
      complete: async (req) => {
        if (req.purpose !== 'evaluate_submission') return mock.complete(req);
        if (++calls <= MAX_TRANSIENT_ATTEMPTS + 2) throw providerError(429);
        return mock.complete(req);
      },
    });
    const { auth } = await submitCohort(1);
    await settle();
    for (let i = 1; i < MAX_TRANSIENT_ATTEMPTS; i++) { await dueNow(); await sweepEvaluations(); await settle(); }
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('failed');

    const sub = (await pool.query('SELECT id FROM submissions')).rows[0].id;
    expect((await request(app).post(`/submissions/${sub}/evaluate`).set('Authorization', auth)).status).toBe(202);
    await settle();
    // Before the fix this 429 failed it again immediately (the old counter was already at the limit).
    expect((await pool.query('SELECT status, transient_attempts FROM evaluations')).rows[0]).toEqual({ status: 'pending', transient_attempts: 1 });
    await dueNow(); await sweepEvaluations(); await settle(); // 429 again, still queued
    await dueNow(); await sweepEvaluations(); await settle(); // provider recovered
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('completed');
  });

  it('a real error (not a rate limit) still fails straight away for a manual retry', async () => {
    setLlmForTests({
      model: 'broken',
      complete: async (req) => {
        if (req.purpose === 'evaluate_submission') throw providerError(400);
        return new MockProvider().complete(req);
      },
    });
    await submitCohort(1);
    await settle();
    expect((await pool.query('SELECT status FROM evaluations')).rows[0].status).toBe('failed');
  });

  it('a cohort of 30 hitting a rate-limited provider ends with every evaluation completed, none failed', async () => {
    // Provider allows only 3 calls in flight; anything above gets a 429. EVAL_CONCURRENCY (4) is set too high for it.
    const mock = new MockProvider();
    let inFlight = 0;
    let refused = 0;
    setLlmForTests({
      model: 'quota-3',
      complete: async (req) => {
        if (req.purpose !== 'evaluate_submission') return mock.complete(req);
        if (inFlight >= 3) { refused++; throw providerError(429); }
        inFlight++;
        try { await sleep(20); return await mock.complete(req); } finally { inFlight--; }
      },
    });
    await submitCohort(30);
    await settle();
    for (let i = 0; i < MAX_TRANSIENT_ATTEMPTS && (await pool.query(`SELECT 1 FROM evaluations WHERE status='pending'`)).rowCount; i++) {
      await dueNow(); await sweepEvaluations();
      await settle();
    }
    const { rows } = await pool.query(`SELECT status, count(*)::int AS n FROM evaluations GROUP BY status ORDER BY status`);
    expect(rows).toEqual([{ status: 'completed', n: 30 }]);
    // Adaptive throttle: it backs off after the first refusals instead of hammering the provider.
    expect(refused).toBeLessThanOrEqual(3);
  });

  it('honours the provider\'s Retry-After before starting more calls', async () => {
    const mock = new MockProvider();
    const starts: number[] = [];
    let first = true;
    setLlmForTests({
      model: 'retry-after',
      complete: async (req) => {
        if (req.purpose !== 'evaluate_submission') return mock.complete(req);
        starts.push(Date.now());
        if (first) {
          first = false;
          throw Object.assign(providerError(429), { headers: { 'retry-after': '1' } });
        }
        return mock.complete(req);
      },
    });
    resetThrottle();
    // Force one-at-a-time so the order is deterministic.
    await submitCohort(1);
    await settle();
    await dueNow(); await sweepEvaluations();
    await settle();
    expect(starts).toHaveLength(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(950);
  });
});

describe('found by persona testing: answers in any language are stored, graded and ranked', () => {
  it('a Japanese answer is submitted (no 500), its quotes verify, and the candidate is ranked', async () => {
    const answer = 'まずAPIの前にキャッシュを置きます。なぜなら、読み込みが多いからです。リリース前に負荷テストを行い、エラー率を監視します。';
    const sentences = answer.split('。').filter(Boolean);
    const mock = new MockProvider();
    setLlmForTests({
      model: 'ja',
      complete: async (req) => {
        if (req.purpose !== 'evaluate_submission') return mock.complete(req);
        const rubric = JSON.parse(userText(req).match(/<rubric>([\s\S]*?)<\/rubric>/)![1]);
        return JSON.stringify({
          criteria: rubric.map((c: { name: string }, i: number) => ({ name: c.name, score: 4, evidence: [sentences[i]], reason: 'ok' })),
        });
      },
    });
    const { auth, jobId } = await (async () => {
      const { auth } = await newRecruiter();
      const jobId = await createApprovedJob(auth);
      const { token } = await createInvite(auth, jobId);
      await request(app).post(`/public/a/${token}/start`);
      const res = await request(app).post(`/public/a/${token}/submit`).send({ answer });
      expect(res.status).toBe(201);
      return { auth, jobId };
    })();
    await settle();
    const [r] = (await request(app).get(`/jobs/${jobId}/results`).set('Authorization', auth)).body.results;
    expect(r.submission.answer_text).toBe(answer); // stored intact
    expect(r).toMatchObject({ ranking_status: 'ranked', rank: 1 });
    expect(r.evaluation).toMatchObject({ ai_total: 4, coverage: 100 });
  });

  it('the migration refuses a database that is not UTF-8, with instructions to fix it', async () => {
    const { runMigrations } = await import('../src/db/migrate');
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const name = `proofhire_enc_check_${process.pid}`;
    try {
      await pool.query(`CREATE DATABASE ${name} ENCODING 'LATIN1' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`);
    } catch {
      return; // no CREATEDB permission here (e.g. some CI setups): nothing to check
    }
    try {
      url.pathname = `/${name}`;
      await expect(runMigrations(url.toString())).rejects.toThrow(/LATIN1 encoding.*createdb -E UTF8/s);
    } finally {
      await pool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  });
});
