// Login, sign-up and flood limits, exercised through the REAL auth router (real handlers, real database), with
// small limits so the tests stay fast.
import express from 'express';
import { request, resetDb, closeDb } from './helpers';
import { AuthLimits, createAuthRouter } from '../src/routes/auth';
import { errorHandler } from '../src/errors';
import { config } from '../src/config';
import { CLIENT_IP_HEADER, PROXY_KEY_HEADER } from '../src/middleware/clientIp';

const SECRET = 'p'.repeat(40);
const LIMITS: AuthLimits = { failuresPerAccount: 3, failuresPerAccountAnywhere: 6, registrationsPerIp: 3, perIp: 1000 };

function authApp(limits = LIMITS) {
  const a = express();
  a.use(express.json());
  a.use('/auth', createAuthRouter(limits));
  a.use(errorHandler);
  return a;
}

/** A request as the web proxy sends it: the browser's address, vouched for by the shared secret. */
const viaProxy = (r: any, ip: string, key = SECRET) =>
  r.set(CLIENT_IP_HEADER, ip).set(PROXY_KEY_HEADER, key);

const original = config.proxySharedSecret;
beforeEach(async () => {
  await resetDb();
  (config as { proxySharedSecret: string }).proxySharedSecret = SECRET;
});
afterEach(() => {
  (config as { proxySharedSecret: string }).proxySharedSecret = original;
});
afterAll(closeDb);

function register(a: express.Express, email: string, ip = '192.0.2.50') {
  return viaProxy(request(a).post('/auth/register?mode=bearer'), ip).send({ email, password: 'password123' });
}
const login = (a: express.Express, url: string, email: string, password: string, ip = '203.0.113.9', key = SECRET) =>
  viaProxy(request(a).post(url), ip, key).send({ email, password });

describe('#1 the login limit covers every spelling of the login URL', () => {
  it.each(['/auth/login', '/auth/LOGIN', '/auth/login/', '/auth/Login/'])('%s is limited', async (url) => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    for (let i = 0; i < 3; i++) await login(a, url, 'boss@firm.dev', 'wrong-password').expect(401);
    await login(a, url, 'boss@firm.dev', 'wrong-password').expect(429);
    // The correct password is refused too while locked: the limiter runs before the password check.
    await login(a, url, 'boss@firm.dev', 'password123').expect(429);
  });

  it('mixing spellings shares one budget', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password').expect(401);
    await login(a, '/auth/LOGIN', 'boss@firm.dev', 'wrong-password').expect(401);
    await login(a, '/auth/login/', 'boss@firm.dev', 'wrong-password').expect(401);
    await login(a, '/auth/LoGiN', 'boss@firm.dev', 'wrong-password').expect(429);
  });

  it('successful logins do not use up the limit', async () => {
    const a = authApp();
    await register(a, 'busy@firm.dev');
    for (let i = 0; i < 8; i++) await login(a, '/auth/login', 'busy@firm.dev', 'password123').expect(200);
  });
});

describe('#2 limits are per person, using the address the web proxy vouches for', () => {
  it('an attacker locks out only themselves; the recruiter on another network still logs in', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    for (let i = 0; i < 3; i++) await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', '203.0.113.9').expect(401);
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', '203.0.113.9').expect(429);
    await login(a, '/auth/login', 'boss@firm.dev', 'password123', '198.51.100.4').expect(200);
  });

  it('one attacker failing on many accounts does not block other people behind the same web server', async () => {
    const a = authApp({ ...LIMITS, perIp: 5 });
    await register(a, 'real@firm.dev', '192.0.2.1');
    for (let i = 0; i < 5; i++) await login(a, '/auth/login', `nobody${i}@x.dev`, 'wrong-password', '203.0.113.9').expect(401);
    await login(a, '/auth/login', 'nobody9@x.dev', 'wrong-password', '203.0.113.9').expect(429); // attacker's address is done
    await login(a, '/auth/login', 'real@firm.dev', 'password123', '198.51.100.4').expect(200); // everyone else is fine
  });

  it('the account-wide cap still stops guessing spread over many addresses', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    for (let i = 0; i < 6; i++) await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', `203.0.113.${i}`).expect(401);
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', '203.0.113.200').expect(429);
  });

  it('a forwarded address without the secret is ignored (clients cannot pick their own address)', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    for (let i = 0; i < 3; i++) {
      // A different fake address every time, with a wrong key: all of them land in the caller's real bucket.
      await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', `10.0.0.${i}`).set(PROXY_KEY_HEADER, 'not-the-secret').expect(401);
    }
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', '10.0.0.99').set(PROXY_KEY_HEADER, 'not-the-secret').expect(429);
  });

  it('X-Forwarded-For is never believed on its own', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    const spoof = (i: number) =>
      request(a).post('/auth/login').set('X-Forwarded-For', `10.9.9.${i}`).send({ email: 'boss@firm.dev', password: 'wrong-password' });
    for (let i = 0; i < 3; i++) await spoof(i).expect(401);
    await spoof(50).expect(429);
  });

  it('with no secret configured, the forwarded header is ignored even if it is sent', async () => {
    (config as { proxySharedSecret: string }).proxySharedSecret = '';
    const a = authApp();
    await request(a).post('/auth/register?mode=bearer').send({ email: 'boss@firm.dev', password: 'password123' });
    for (let i = 0; i < 3; i++) await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', `10.1.1.${i}`, '').expect(401);
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', '10.1.1.77', '').expect(429);
  });

  it('a malformed forwarded address is not used as a key', async () => {
    const a = authApp();
    await register(a, 'boss@firm.dev');
    for (let i = 0; i < 3; i++) await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', `not-an-ip-${i}`).expect(401);
    await login(a, '/auth/login', 'boss@firm.dev', 'wrong-password', 'not-an-ip-x').expect(429);
  });
});

describe('#3 sign-ups are limited', () => {
  it('counts successful sign-ups too, per address', async () => {
    const a = authApp();
    for (let i = 0; i < 3; i++) await register(a, `new${i}@firm.dev`).expect(201);
    await register(a, 'new3@firm.dev').expect(429);
    await register(a, 'new4@firm.dev', '198.51.100.4').expect(201); // someone else is unaffected
  });

  it('failed sign-ups count as well', async () => {
    const a = authApp();
    await register(a, 'dupe@firm.dev').expect(201);
    await register(a, 'dupe@firm.dev').expect(409);
    await register(a, 'dupe@firm.dev').expect(409);
    await register(a, 'fresh@firm.dev').expect(429);
  });

  it('/auth/REGISTER is limited too', async () => {
    const a = authApp();
    for (let i = 0; i < 3; i++) {
      await viaProxy(request(a).post('/auth/REGISTER?mode=bearer'), '192.0.2.50').send({ email: `u${i}@x.dev`, password: 'password123' }).expect(201);
    }
    await viaProxy(request(a).post('/auth/Register/?mode=bearer'), '192.0.2.50').send({ email: 'u9@x.dev', password: 'password123' }).expect(429);
  });
});
