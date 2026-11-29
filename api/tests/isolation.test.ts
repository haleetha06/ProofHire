import { app, request, resetDb, pool, newRecruiter } from './helpers';

beforeEach(resetDb);
afterAll(() => pool.end());

async function createJob(auth: string) {
  const res = await request(app).post('/jobs').set('Authorization', auth)
    .send({ title: 'Backend Engineer', description: 'Build and maintain REST APIs in Node.js.' });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('recruiter data isolation', () => {
  it('requires auth', async () => {
    expect((await request(app).get('/jobs')).status).toBe(401);
  });

  it('recruiter B cannot read or list recruiter A\'s job', async () => {
    const a = await newRecruiter();
    const b = await newRecruiter();
    const jobId = await createJob(a.auth);

    expect((await request(app).get(`/jobs/${jobId}`).set('Authorization', a.auth)).status).toBe(200);
    expect((await request(app).get(`/jobs/${jobId}`).set('Authorization', b.auth)).status).toBe(404);
    const list = await request(app).get('/jobs').set('Authorization', b.auth);
    expect(list.body).toEqual([]);
  });

  it('invalid ids return 404, not 500', async () => {
    const a = await newRecruiter();
    expect((await request(app).get('/jobs/not-a-uuid').set('Authorization', a.auth)).status).toBe(404);
  });
});
