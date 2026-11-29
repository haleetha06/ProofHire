import request from 'supertest';
import { createApp } from '../src/app';
import { pool } from '../src/db/pool';

export const app = createApp();

export async function resetDb() {
  await pool.query(
    `TRUNCATE recruiters, jobs, assessments, candidates, invites, submissions, evaluations, criterion_scores CASCADE`,
  );
}

let counter = 0;
/** Registers a fresh recruiter and returns an Authorization header value. */
export async function newRecruiter(): Promise<{ auth: string; email: string }> {
  const email = `r${Date.now()}_${counter++}@test.dev`;
  const res = await request(app).post('/auth/register').send({ email, password: 'password123' });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { auth: `Bearer ${res.body.token}`, email };
}

export { request, pool };

export async function createJob(auth: string): Promise<string> {
  const res = await request(app).post('/jobs').set('Authorization', auth)
    .send({ title: 'Backend Engineer', description: 'Build and maintain REST APIs in Node.js and PostgreSQL.' });
  if (res.status !== 201) throw new Error(`createJob failed: ${res.status}`);
  return res.body.id;
}

/** Job with a generated + approved assessment (mock LLM). */
export async function createApprovedJob(auth: string): Promise<string> {
  const jobId = await createJob(auth);
  await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth).expect(201);
  await request(app).post(`/jobs/${jobId}/assessment/approve`).set('Authorization', auth).expect(200);
  return jobId;
}
