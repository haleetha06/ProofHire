import { app, request, resetDb, pool, newRecruiter, createJob, closeDb } from './helpers';
import { setLlmForTests } from '../src/llm';
import { LlmProvider } from '../src/llm/types';
import { MockProvider } from '../src/llm/mock';

beforeEach(resetDb);
afterEach(() => setLlmForTests(null));
afterAll(closeDb);

describe('assessment generation, editing, approval', () => {
  it('generates a valid draft with rubric weights summing to 100', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const res = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('draft');
    expect(res.body.model).toBe('mock-llm-v1');
    expect(res.body.prompt_version).toBe('assessment-v2');
    const total = res.body.rubric.reduce((s: number, c: any) => s + c.weight, 0);
    expect(total).toBe(100);
  });

  it('edits a draft, rejects bad weights, and becomes read-only after approval', async () => {
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const gen = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    const edited = { skills: gen.body.skills, task: { ...gen.body.task, time_limit_minutes: 30 }, rubric: gen.body.rubric };

    const put = await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth).send(edited);
    expect(put.status).toBe(200);
    expect(put.body.task.time_limit_minutes).toBe(30);

    const badRubric = edited.rubric.map((c: any, i: number) => (i === 0 ? { ...c, weight: c.weight + 1 } : c));
    const bad = await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth).send({ ...edited, rubric: badRubric });
    expect(bad.status).toBe(400);

    expect((await request(app).post(`/jobs/${jobId}/assessment/approve`).set('Authorization', auth)).status).toBe(200);
    expect((await request(app).put(`/jobs/${jobId}/assessment`).set('Authorization', auth).send(edited)).status).toBe(409);
    expect((await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth)).status).toBe(409);
  });
});

describe('malformed LLM output', () => {
  it('retries once and succeeds if the second reply is valid', async () => {
    const good = new MockProvider();
    let calls = 0;
    const flaky: LlmProvider = {
      model: 'flaky',
      complete: async (req) => (++calls === 1 ? 'Sure! {"skills": [oops not json' : good.complete(req)),
    };
    setLlmForTests(flaky);
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const res = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    expect(res.status).toBe(201);
    expect(calls).toBe(2);
  });

  it('returns a clear 502 (no crash) when both attempts are invalid', async () => {
    let calls = 0;
    setLlmForTests({ model: 'broken', complete: async () => { calls++; return '{"skills": "not an array"}'; } });
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    expect(res.status).toBe(502);
    // A plain sentence for the recruiter; the technical detail goes to the server log only.
    expect(res.body.error).toBe("The AI couldn't produce a usable draft this time. Please try Generate again.");
    expect(res.body.error).not.toMatch(/LLM|invalid output|attempts|skills/);
    expect(logged.mock.calls.flat().join(' ')).toMatch(/invalid output after 2 attempts/);
    logged.mockRestore();
    expect(calls).toBe(2);
    // Server still healthy, nothing stored
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get(`/jobs/${jobId}/assessment`).set('Authorization', auth)).status).toBe(404);
  });

  it('returns 502 when the provider throws (network/API failure)', async () => {
    setLlmForTests({ model: 'down', complete: async () => { throw new Error('ECONNRESET'); } });
    const { auth } = await newRecruiter();
    const jobId = await createJob(auth);
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).post(`/jobs/${jobId}/assessment/generate`).set('Authorization', auth);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("The AI service isn't responding right now. Please try again in a minute.");
    expect(logged.mock.calls.flat().join(' ')).toMatch(/ECONNRESET/);
    logged.mockRestore();
  });
});
