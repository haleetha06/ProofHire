import { app, request, resetDb, pool, newRecruiter, createJob, createEvaluatedSubmission, closeDb } from './helpers';

beforeEach(resetDb);
afterAll(closeDb);

describe('recruiter data isolation', () => {
  it('requires auth', async () => {
    expect((await request(app).get('/jobs')).status).toBe(401);
    expect((await request(app).get('/jobs/00000000-0000-0000-0000-000000000000/results')).status).toBe(401);
  });

  it('invalid ids return 404, not 500', async () => {
    const a = await newRecruiter();
    expect((await request(app).get('/jobs/not-a-uuid').set('Authorization', a.auth)).status).toBe(404);
    const res = await request(app).patch('/criterion-scores/xyz/override').set('Authorization', a.auth)
      .send({ score: 3, reason: 'valid reason' });
    expect(res.status).toBe(404);
  });

  it('recruiter B does not see recruiter A jobs in the list', async () => {
    const a = await newRecruiter();
    const b = await newRecruiter();
    await createJob(a.auth);
    expect((await request(app).get('/jobs').set('Authorization', b.auth)).body).toEqual([]);
  });

  it('recruiter B gets 404 on every endpoint touching A job, assessment, candidates and scores', async () => {
    const a = await newRecruiter();
    const b = await newRecruiter();
    const { jobId, inviteId, submissionId, criterionId } = await createEvaluatedSubmission(a.auth, 'I would write tests first.');
    const assessment = (await request(app).get(`/jobs/${jobId}/assessment`).set('Authorization', a.auth)).body;
    const editBody = { skills: assessment.skills, task: assessment.task, rubric: assessment.rubric };

    const attempts: [string, string, object?][] = [
      ['get', `/jobs/${jobId}`],
      ['get', `/jobs/${jobId}/assessment`],
      ['post', `/jobs/${jobId}/assessment/generate`],
      ['put', `/jobs/${jobId}/assessment`, editBody],
      ['post', `/jobs/${jobId}/assessment/approve`],
      ['post', `/jobs/${jobId}/invites`, { name: 'Eve', email: 'eve@x.dev' }],
      ['get', `/jobs/${jobId}/invites`],
      ['get', `/jobs/${jobId}/results`],
      ['patch', `/criterion-scores/${criterionId}/override`, { score: 1, reason: 'sabotage attempt' }],
      ['patch', `/invites/${inviteId}/decision`, { status: 'reject', reason: 'not a fit for the role' }],
      ['post', `/submissions/${submissionId}/evaluate`],
    ];
    for (const [method, url, body] of attempts) {
      const res = await (request(app) as any)[method](url).set('Authorization', b.auth).send(body ?? {});
      expect({ method, url, status: res.status }).toEqual({ method, url, status: 404 });
      expect(JSON.stringify(res.body)).not.toMatch(/Casey|casey@example\.com/);
    }

    // Nothing was changed by B's attempts.
    const cs = await pool.query('SELECT override_score FROM criterion_scores WHERE id = $1', [criterionId]);
    expect(cs.rows[0].override_score).toBeNull();
    const inv = await pool.query('SELECT final_status FROM invites WHERE id = $1', [inviteId]);
    expect(inv.rows[0].final_status).toBeNull();
    expect((await pool.query('SELECT count(*)::int AS n FROM candidates')).rows[0].n).toBe(1);
    const a2 = await request(app).get(`/jobs/${jobId}/assessment`).set('Authorization', a.auth);
    expect(a2.body.updated_at).toBe(assessment.updated_at);
  });
});
