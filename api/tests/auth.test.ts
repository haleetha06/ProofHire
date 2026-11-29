import { app, request, resetDb, pool } from './helpers';

beforeEach(resetDb);
afterAll(() => pool.end());

describe('auth', () => {
  it('registers and logs in', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'A@x.dev', password: 'password123' });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();

    const login = await request(app).post('/auth/login').send({ email: 'a@x.dev', password: 'password123' });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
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
  });

  it('rejects duplicate email and invalid input', async () => {
    await request(app).post('/auth/register').send({ email: 'c@x.dev', password: 'password123' });
    expect((await request(app).post('/auth/register').send({ email: 'C@x.dev', password: 'password123' })).status).toBe(409);
    expect((await request(app).post('/auth/register').send({ email: 'nope', password: 'x' })).status).toBe(400);
  });
});
