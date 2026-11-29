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
