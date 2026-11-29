import { app, request, resetDb, pool, newRecruiter, createInvite, createJob } from './helpers';

beforeEach(resetDb);
afterAll(() => pool.end());

const ANSWER = 'I would start by clarifying requirements. Then I would design the API and write tests first.';

describe('invites', () => {
  it('cannot invite before the assessment is approved', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth).expect(201);
    const res = await request(app).post(`/jobs/${jobId}/invites`).set('Authorization', auth).send({ name: 'X', email: 'x@y.dev' });
    expect(res.status).toBe(409);
  });

  it('stores only a hash of the token, never the token itself', async () => {
    const { auth } = await newRecruiter();
    const { token } = await createInvite(auth);
    const { rows } = await pool.query('SELECT token_hash FROM invites');
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('unknown tokens return 404', async () => {
    expect((await request(app).get('/public/a/' + 'x'.repeat(43))).status).toBe(404);
  });
});

describe('timed session', () => {
  it('hides instructions until start; start sets a server-side deadline and is idempotent', async () => {
    const { auth } = await newRecruiter();
    const { token } = await createInvite(auth);
    const before = await request(app).get(`/public/a/${token}`);
    expect(before.body.state).toBe('not_started');
    expect(before.body.task.instructions).toBeNull();

    const start = await request(app).post(`/public/a/${token}/start`);
    expect(start.body.state).toBe('in_progress');
    expect(start.body.task.instructions).toBeTruthy();
    const minutes = (new Date(start.body.deadline).getTime() - new Date(start.body.started_at).getTime()) / 60000;
    expect(minutes).toBe(45); // mock assessment time limit

    const again = await request(app).post(`/public/a/${token}/start`);
    expect(again.body.deadline).toBe(start.body.deadline);
  });

  it('autosaves drafts while running', async () => {
    const { auth } = await newRecruiter();
    const { token } = await createInvite(auth);
    expect((await request(app).put(`/public/a/${token}/draft`).send({ text: 'early' })).status).toBe(409); // not started
    await request(app).post(`/public/a/${token}/start`);
    expect((await request(app).put(`/public/a/${token}/draft`).send({ text: 'my draft' })).status).toBe(200);
    expect((await request(app).get(`/public/a/${token}`)).body.draft_text).toBe('my draft');
  });

  it('rejects submission after deadline + 30s grace', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await pool.query(`UPDATE invites SET deadline = now() - interval '31 seconds' WHERE id = $1`, [inviteId]);

    const res = await request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER });
    expect(res.status).toBe(403);
    expect((await pool.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n).toBe(0);
    expect((await request(app).put(`/public/a/${token}/draft`).send({ text: 'late' })).status).toBe(409);
  });

  it('accepts submission inside the grace window', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await pool.query(`UPDATE invites SET deadline = now() - interval '10 seconds' WHERE id = $1`, [inviteId]);
    expect((await request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER })).status).toBe(201);
  });

  it('rejects submitting before start', async () => {
    const { auth } = await newRecruiter();
    const { token } = await createInvite(auth);
    expect((await request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER })).status).toBe(409);
  });

  it('rejects duplicate submissions (sequential and concurrent)', async () => {
    const { auth } = await newRecruiter();
    const { token } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);

    const results = await Promise.all([
      request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER }),
      request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER + ' v2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const third = await request(app).post(`/public/a/${token}/submit`).send({ answer: ANSWER });
    expect(third.status).toBe(409);
    expect((await pool.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n).toBe(1);
  });

  it('the DB unique constraint itself blocks a second submission row', async () => {
    const { auth } = await newRecruiter();
    const { token, inviteId } = await createInvite(auth);
    await request(app).post(`/public/a/${token}/start`);
    await pool.query('INSERT INTO submissions (invite_id, answer_text) VALUES ($1, $2)', [inviteId, 'a']);
    await expect(
      pool.query('INSERT INTO submissions (invite_id, answer_text) VALUES ($1, $2)', [inviteId, 'b']),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
