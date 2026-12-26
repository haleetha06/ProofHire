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

// ---------------------------------------------------------------------------------------------------------------
import { setEmailForTests, EmailMessage } from '../src/email';

describe('invite links: expiry, revoke, resend', () => {
  const inviteRow = async (id: string) =>
    (await pool.query('SELECT expires_at, revoked_at, token_hash FROM invites WHERE id = $1', [id])).rows[0];

  it('a new link expires after 14 days by default (custom expiry allowed)', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const a = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'A', email: 'a@x.dev' });
    const days = (new Date(a.body.expires_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    const b = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'B', email: 'b@x.dev', expires_in_days: 3 });
    expect((new Date(b.body.expires_at).getTime() - Date.now()) / 86_400_000).toBeLessThan(3.1);
    expect((await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'C', email: 'c@x.dev', expires_in_days: 0 })).status).toBe(400);
  });

  it('an expired, unopened link cannot be started', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await pool.query(`UPDATE invites SET expires_at = now() - interval '1 minute' WHERE id = $1`, [inviteId]);
    expect((await request(app).get(`/public/a/${token}`)).body.state).toBe('link_expired');
    const start = await request(app).post(`/public/a/${token}/start`);
    expect(start.status).toBe(410);
    expect(start.body.error).toMatch(/expired/);
  });

  it('expiry does not cut off a candidate who already started (their deadline governs)', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await pool.query(`UPDATE invites SET expires_at = now() - interval '1 minute' WHERE id = $1`, [inviteId]);
    expect((await request(app).put(`/public/a/${token}/draft`).send({ text: 'still working' })).status).toBe(200);
    expect((await request(app).post(`/public/a/${token}/submit`).send({ answer: 'I would add a cache and load tests.' })).status).toBe(201);
  });

  it('revoking stops the link: no start, no saving, no submit, and no auto-submit of the draft', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await request(app).put(`/public/a/${token}/draft`).send({ text: 'a draft that must not be auto-submitted' });
    const r = await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', auth);
    expect(r.status).toBe(200);
    expect(r.body.revoked_at).toBeTruthy();

    expect((await request(app).get(`/public/a/${token}`)).body.state).toBe('revoked');
    expect((await request(app).put(`/public/a/${token}/draft`).send({ text: 'x' })).status).toBe(409);
    expect((await request(app).post(`/public/a/${token}/submit`).send({ answer: 'late answer' })).status).toBe(410);
    await pool.query(`UPDATE invites SET deadline = now() - interval '1 hour' WHERE id = $1`, [inviteId]);
    await request(app).get(`/public/a/${token}`); // would trigger auto-submit
    expect((await pool.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n).toBe(0);
  });

  it('cannot revoke after a submission (the answer stays on record), and other recruiters get 404', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await request(app).post(`/public/a/${token}/submit`).send({ answer: 'I would add a cache and load tests.' });
    expect((await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', auth)).status).toBe(409);
    const other = await newRecruiter();
    expect((await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', other.auth)).status).toBe(404);
    expect((await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', other.auth)).status).toBe(404);
  });

  it('resend issues a NEW link: the old one dies, the new one works, revocation and expiry are reset', async () => {
    const { auth } = await newRecruiter();
    const { token: oldToken, inviteId } = await createInvite(auth);
    await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', auth);
    await pool.query(`UPDATE invites SET expires_at = now() - interval '1 day' WHERE id = $1`, [inviteId]);

    const res = await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', auth).send({ expires_in_days: 7 });
    expect(res.status).toBe(200);
    const newToken = res.body.link.split('/a/')[1];
    expect(newToken).not.toBe(oldToken);
    expect((await request(app).get(`/public/a/${oldToken}`)).status).toBe(404);
    expect((await request(app).get(`/public/a/${newToken}`)).body.state).toBe('not_started');
    const row = await inviteRow(inviteId);
    expect(row.revoked_at).toBeNull();
    expect(new Date(row.expires_at).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
  });

  it('resend is refused once the candidate has started (it would lock them out mid-task)', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    const res = await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', auth);
    expect(res.status).toBe(409);
    expect((await request(app).get(`/public/a/${token}`)).body.state).toBe('in_progress');
  });
});

describe('invite emails', () => {
  let outbox: EmailMessage[] = [];
  afterEach(() => setEmailForTests(undefined));
  const capture = (fail = false) => {
    outbox = [];
    setEmailForTests({
      name: 'test',
      send: async (m) => {
        if (fail) throw new Error('provider down');
        outbox.push(m);
        return 'sent';
      },
    });
  };

  it('emails the candidate their personal link, and logs the delivery WITHOUT storing the link', async () => {
    capture();
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const res = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'Rosa <b>', email: 'rosa@x.dev' });
    expect(res.body.email).toEqual({ status: 'sent' });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('rosa@x.dev');
    expect(outbox[0].text).toContain(res.body.link);
    expect(outbox[0].html).toContain('Rosa &lt;b&gt;'); // names are escaped in HTML
    expect(outbox[0].html).not.toContain('<b>');

    const log = (await pool.query('SELECT * FROM email_log')).rows;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: 'invite', to_email: 'rosa@x.dev', status: 'sent', provider: 'test' });
    expect(JSON.stringify(log)).not.toContain(res.body.link.split('/a/')[1]); // the secret token is never stored

    const list = (await request(app).get(`/jobs/${jobId}/invites`).set('Authorization', auth)).body;
    expect(list[0].email_status).toBe('sent');
  });

  it('send_email: false skips the email; a provider failure still returns the link', async () => {
    capture();
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const skipped = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'A', email: 'a@x.dev', send_email: false });
    expect(skipped.body.email).toEqual({ status: 'skipped' });
    expect(outbox).toHaveLength(0);

    capture(true);
    const failed = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'B', email: 'b@x.dev' });
    expect(failed.status).toBe(201);
    expect(failed.body.link).toBeTruthy();
    expect(failed.body.email.status).toBe('failed');
    expect((await pool.query(`SELECT status FROM email_log`)).rows).toEqual([{ status: 'failed' }]);
  });

  it('without an email provider, the recruiter is told to send the link themselves', async () => {
    setEmailForTests(null);
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const res = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'A', email: 'a@x.dev' });
    expect(res.body.email).toEqual({ status: 'not_configured' });
  });

  it('resend emails the NEW link', async () => {
    capture();
    const { auth } = await newRecruiter();
    const { inviteId } = await createInvite(auth);
    const res = await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', auth);
    expect(outbox.at(-1)!.text).toContain(res.body.link);
    expect((await pool.query(`SELECT kind FROM email_log ORDER BY created_at DESC LIMIT 1`)).rows[0].kind).toBe('resend');
  });
});

describe('audit trail: every human action is recorded, append-only', () => {
  const { createEvaluatedSubmission } = require('./helpers');
  const audit = async (auth: string, jobId: string, inviteId?: string) =>
    (await request(app).get(`/jobs/${jobId}/audit${inviteId ? `?invite_id=${inviteId}` : ''}`).set('Authorization', auth)).body;

  it('keeps EVERY override with before/after values and reasons (it used to keep only the latest)', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const { submissionId } = await createEvaluatedSubmission(auth, 'I would add a cache in front of the API and load test it before release.', jobId);
    const cs = (await pool.query(
      `SELECT cs.id, cs.ai_score FROM criterion_scores cs JOIN evaluations e ON e.id = cs.evaluation_id
        WHERE e.submission_id = $1 ORDER BY cs.name LIMIT 1`, [submissionId])).rows[0];

    await request(app).patch(`/criterion-scores/${cs.id}/override`).set('Authorization', auth).send({ score: 4, reason: 'Strong caching plan' });
    await request(app).patch(`/criterion-scores/${cs.id}/override`).set('Authorization', auth).send({ score: 2, reason: 'Re-read: no invalidation strategy' });

    const overrides = (await audit(auth, jobId)).filter((e: any) => e.action === 'score_override');
    expect(overrides).toHaveLength(2);
    expect(overrides[0]).toMatchObject({ before_value: { ai_score: cs.ai_score, override_score: null }, after_value: { override_score: 4 }, reason: 'Strong caching plan' });
    expect(overrides[1]).toMatchObject({ before_value: { override_score: 4, override_reason: 'Strong caching plan' }, after_value: { override_score: 2 } });
    expect(overrides[1].actor_email).toMatch(/@test\.dev$/);
  });

  it('records approval (with the frozen rubric), invites, revokes, resends, decisions and retries', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const { inviteId, token } = await createInvite(auth, jobId);
    await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', auth);
    await request(app).post(`/invites/${inviteId}/revoke`).set('Authorization', auth); // no-op: recorded once
    await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', auth);
    await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'hold' });
    await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'hold' }); // unchanged: not recorded
    await request(app).patch(`/invites/${inviteId}/decision`).set('Authorization', auth).send({ status: 'advance' });

    const events = await audit(auth, jobId);
    expect(events.map((e: any) => e.action)).toEqual([
      'assessment_approved', 'invite_created', 'invite_revoked', 'invite_resent', 'decision', 'decision',
    ]);
    expect(events[0].after_value.rubric.length).toBeGreaterThanOrEqual(3);
    expect(events.at(-1)).toMatchObject({ before_value: { status: 'hold' }, after_value: { status: 'advance' } });
    expect(token).toBeTruthy();
  });

  it('filters by candidate, and other recruiters cannot read it', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    const a = await createInvite(auth, jobId);
    await createInvite(auth, jobId);
    expect((await audit(auth, jobId, a.inviteId)).map((e: any) => e.action)).toEqual(['invite_created']);
    const other = await newRecruiter();
    expect((await request(app).get(`/jobs/${jobId}/audit`).set('Authorization', other.auth)).status).toBe(404);
  });

  it('the database refuses to edit or delete audit events', async () => {
    const { auth } = await newRecruiter();
    await createApprovedJob(auth);
    await expect(pool.query(`UPDATE audit_events SET reason = 'tampered'`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
    expect((await pool.query('SELECT count(*)::int AS n FROM audit_events')).rows[0].n).toBe(1);
  });

  it('deleting a whole job still cleans up its events (cascade is allowed)', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createApprovedJob(auth);
    await pool.query('DELETE FROM jobs WHERE id = $1', [jobId]);
    expect((await pool.query('SELECT count(*)::int AS n FROM audit_events')).rows[0].n).toBe(0);
  });
});

describe('rubric editing: recruiters can add and remove criteria (3-5)', () => {
  const { createJob } = require('./helpers');
  const anchors = { '1': 'none', '2': 'weak', '3': 'ok', '4': 'good', '5': 'excellent' };
  const crit = (name: string, weight: number) => ({ name, weight, anchors });

  it('saves a 5-criterion rubric and refuses 2 or 6', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const gen = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    const base = { skills: gen.body.skills, task: gen.body.task };
    const five = [crit('A', 20), crit('B', 20), crit('C', 20), crit('D', 20), crit('E', 20)];
    const ok = await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth).send({ ...base, rubric: five });
    expect(ok.status).toBe(200);
    expect(ok.body.rubric).toHaveLength(5);
    expect((await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth)
      .send({ ...base, rubric: [crit('A', 50), crit('B', 50)] })).status).toBe(400);
    expect((await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth)
      .send({ ...base, rubric: [...five.map((c) => ({ ...c, weight: 15 })), crit('F', 25)] })).status).toBe(400);
  });
});
