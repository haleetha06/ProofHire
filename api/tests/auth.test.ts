import { app, request, resetDb, pool, closeDb } from './helpers';

beforeEach(resetDb);
afterAll(closeDb);

const sessionCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('ph_session='));

describe('auth', () => {
  it('registers and logs in (API clients get a bearer token with ?mode=bearer)', async () => {
    const reg = await request(app).post('/auth/register?mode=bearer').send({ email: 'A@x.dev', password: 'password123' });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();

    const login = await request(app).post('/auth/login?mode=bearer').send({ email: 'a@x.dev', password: 'password123' });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    expect(sessionCookie(login)).toBeUndefined();
  });

  it('stores a bcrypt hash, not the password', async () => {
    await request(app).post('/auth/register').send({ email: 'h@x.dev', password: 'password123' });
    const { rows } = await pool.query('SELECT password_hash FROM recruiters');
    expect(rows[0].password_hash).not.toContain('password123');
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$/);
  });

  it('rejects a wrong password with 401', async () => {
    await request(app).post('/auth/register').send({ email: 'b@x.dev', password: 'password123' });
    const res = await request(app).post('/auth/login').send({ email: 'b@x.dev', password: 'wrongpass1' });
    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('rejects duplicate email and invalid input', async () => {
    await request(app).post('/auth/register').send({ email: 'c@x.dev', password: 'password123' });
    expect((await request(app).post('/auth/register').send({ email: 'C@x.dev', password: 'password123' })).status).toBe(409);
    expect((await request(app).post('/auth/register').send({ email: 'nope', password: 'x' })).status).toBe(400);
  });
});

describe('M3: browser sessions use an httpOnly cookie, never a readable token', () => {
  it('login sets an httpOnly, SameSite cookie and returns NO token in the body', async () => {
    await request(app).post('/auth/register').send({ email: 'd@x.dev', password: 'password123' });
    const res = await request(app).post('/auth/login').send({ email: 'd@x.dev', password: 'password123' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined(); // nothing for page JavaScript (or an XSS payload) to steal
    expect(res.body.recruiter.email).toBe('d@x.dev');
    const cookie = sessionCookie(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it('the cookie authenticates reads, and writes need the CSRF header', async () => {
    const agent = request.agent(app);
    await agent.post('/auth/register').send({ email: 'e@x.dev', password: 'password123' });
    expect((await agent.get('/auth/me')).body.recruiter.email).toBe('e@x.dev');
    expect((await agent.get('/jobs')).status).toBe(200);

    const job = { title: 'Backend engineer', description: 'Build and run reliable APIs for our product.' };
    // A forged cross-site form post can't add custom headers: rejected even though the cookie was sent.
    expect((await agent.post('/jobs').send(job)).status).toBe(403);
    expect((await agent.post('/jobs').set('X-ProofHire-CSRF', '1').send(job)).status).toBe(201);
  });

  it('logout clears the cookie', async () => {
    const agent = request.agent(app);
    await agent.post('/auth/register').send({ email: 'f@x.dev', password: 'password123' });
    const out = await agent.post('/auth/logout');
    expect(out.status).toBe(204);
    expect(sessionCookie(out)).toMatch(/ph_session=;/);
    expect((await agent.get('/auth/me')).status).toBe(401);
  });

  it('a tampered or missing cookie is 401', async () => {
    expect((await request(app).get('/jobs').set('Cookie', 'ph_session=not.a.jwt')).status).toBe(401);
    expect((await request(app).get('/auth/me')).status).toBe(401);
  });

  it('bearer tokens still work for API clients and need no CSRF header', async () => {
    const reg = await request(app).post('/auth/register?mode=bearer').send({ email: 'g@x.dev', password: 'password123' });
    const res = await request(app).post('/jobs').set('Authorization', `Bearer ${reg.body.token}`)
      .send({ title: 'Data engineer', description: 'Own our pipelines, warehouse and data quality.' });
    expect(res.status).toBe(201);
  });
});

describe('login rate limit is per account (works behind the web proxy, where every user shares one IP)', () => {
  const express = require('express');
  const { authRateLimiters } = require('../src/routes/auth');
  function limitedApp() {
    const a = express();
    a.use(express.json());
    a.use(...authRateLimiters({ failuresPerAccount: 3, perIp: 1000 }));
    a.post('/login', (req: any, res: any) => res.sendStatus(req.body.password === 'right' ? 200 : 401));
    return a;
  }

  it('locks one account after repeated failures without locking anyone else out', async () => {
    const a = limitedApp();
    const attempt = (email: string, password: string) => request(a).post('/login').send({ email, password });
    for (let i = 0; i < 3; i++) expect((await attempt('victim@x.dev', 'wrong')).status).toBe(401);
    expect((await attempt('victim@x.dev', 'wrong')).status).toBe(429);
    expect((await attempt('VICTIM@x.dev', 'right')).status).toBe(429); // same account, any capitalisation
    // Everyone else behind the same IP (the proxy) logs in normally.
    expect((await attempt('colleague@x.dev', 'right')).status).toBe(200);
    expect((await attempt('colleague@x.dev', 'wrong')).status).toBe(401);
  });

  it('successful logins do not use up the limit', async () => {
    const a = limitedApp();
    for (let i = 0; i < 10; i++) expect((await request(a).post('/login').send({ email: 'busy@x.dev', password: 'right' })).status).toBe(200);
  });
});
