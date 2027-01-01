import request from 'supertest';
import { createApp } from '../src/app';
import { pool } from '../src/db/pool';
import { settleEvaluations } from '../src/evaluation/store';

/** Waits for background AI evaluations to finish (they no longer block the submit request). */
export const settle = settleEvaluations;

export const app = createApp();

export async function resetDb() {
  await settle(); // let the previous test's background evaluations finish before wiping tables
  await pool.query(
    `TRUNCATE recruiters, jobs, assessments, candidates, invites, submissions, evaluations, criterion_scores CASCADE`,
  );
}

let counter = 0;
/** Registers a fresh recruiter and returns an Authorization header value. */
export async function newRecruiter(): Promise<{ auth: string; email: string }> {
  const email = `r${Date.now()}_${counter++}@test.dev`;
  const res = await request(app).post('/auth/register?mode=bearer').send({ email, password: 'password123' });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { auth: `Bearer ${res.body.token}`, email };
}

export { request, pool };

/** For afterAll: wait for background work, then close the pool. */
export async function closeDb() {
  await settle();
  await pool.end();
}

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

/** Approved job + one invite. Returns the raw candidate token (parsed from the link). */
let inviteCounter = 0;
export async function createInvite(auth: string, jobId?: string) {
  const id = jobId ?? (await createApprovedJob(auth));
  // The first invite is always casey@example.com (PII tests look for it); later ones get a unique address,
  // because the same email can't be invited to the same job twice.
  const n = inviteCounter++;
  const email = n === 0 || !jobId ? 'casey@example.com' : `casey+${n}@example.com`;
  const res = await request(app).post(`/jobs/${id}/invites`).set('Authorization', auth)
    .send({ name: 'Casey Candidate', email });
  if (res.status !== 201) throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
  const token = res.body.link.split('/a/')[1] as string;
  return { jobId: id, inviteId: res.body.invite_id as string, token };
}

/** Full flow up to a completed evaluation. Returns ids needed by results/override tests. */
export async function createEvaluatedSubmission(auth: string, answer: string, jobId?: string) {
  const inv = await createInvite(auth, jobId);
  await request(app).post(`/public/a/${inv.token}/start`).expect(200);
  await request(app).post(`/public/a/${inv.token}/submit`).send({ answer }).expect(201);
  await settle();
  const { rows } = await pool.query(
    `SELECT s.id AS submission_id, cs.id AS criterion_id
       FROM submissions s JOIN evaluations e ON e.submission_id = s.id
       JOIN criterion_scores cs ON cs.evaluation_id = e.id
      WHERE s.invite_id = $1 ORDER BY cs.weight DESC LIMIT 1`,
    [inv.inviteId],
  );
  return { ...inv, submissionId: rows[0]?.submission_id as string, criterionId: rows[0]?.criterion_id as string };
}

/**
 * Waits until the (single) evaluation reaches `status`. Submit answers before the background worker claims the
 * job, so a test that wants to catch it mid-grading must wait for the claim instead of assuming it already happened
 * (it hadn't on a slower CI machine).
 */
export async function waitForEvaluationStatus(status: string, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const row = (await pool.query('SELECT status FROM evaluations')).rows[0];
    if (row?.status === status) return;
    if (Date.now() > end) throw new Error(`evaluation never reached '${status}' (last: ${row?.status ?? 'no row'})`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
