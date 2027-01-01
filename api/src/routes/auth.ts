// POST /auth/register, /auth/login, /auth/logout and GET /auth/me. Passwords are hashed with bcrypt.
// Browsers get an httpOnly session cookie (see middleware/auth.ts). API clients add ?mode=bearer to receive a token
// in the body instead of a cookie.
import { Router } from 'express';
import bcrypt from 'bcrypt';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../db/pool';
import { HttpError } from '../errors';
import { Request, Response } from 'express';
import { clearSessionCookie, recruiterId, requireAuth, sessionOwner, setSessionCookie, signToken } from '../middleware/auth';
import { config } from '../config';

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72), // bcrypt only uses the first 72 bytes
});

export const authRouter = Router();

// Brute-force protection, keyed on the ACCOUNT (email) rather than only the IP. The web app reaches this API through
// its /api proxy, which doesn't forward the client IP, so a per-IP limit there would make every recruiter share one
// bucket and one person's typos could lock out the whole site. Only failed attempts count. A loose per-IP cap stays
// as a flood guard (it also limits account creation).
//
// Two account limits: a tight one per account AND client address, and a loose one per account from anywhere.
// With a single per-account limit, anyone who knew a recruiter's email could lock the real recruiter out with ten
// wrong passwords. Now a stranger on another network only locks out themselves; the account-wide cap still stops a
// distributed guessing attack. (Behind a proxy that hides client addresses, set TRUST_PROXY so they are seen.)
export function authRateLimiters(opts: { failuresPerAccount: number; failuresPerAccountAnywhere?: number; perIp: number }) {
  const common = { windowMs: 15 * 60 * 1000, standardHeaders: true as const, legacyHeaders: false, skipSuccessfulRequests: true };
  const isLogin = (req: Request) => req.method === 'POST' && req.path.startsWith('/login');
  const email = (req: Request) =>
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
  const ip = (req: Request) => ipKeyGenerator(req.ip ?? '');
  const message = { error: 'Too many failed login attempts for this account. Try again in 15 minutes.' };
  return [
    rateLimit({
      ...common,
      limit: opts.failuresPerAccount,
      skip: (req) => !isLogin(req),
      keyGenerator: (req) => (email(req) ? `acct:${email(req)}|ip:${ip(req)}` : `ip:${ip(req)}`),
      message,
    }),
    rateLimit({
      ...common,
      limit: opts.failuresPerAccountAnywhere ?? opts.failuresPerAccount * 5,
      skip: (req) => !isLogin(req) || !email(req),
      keyGenerator: (req) => `acct:${email(req)}`,
      message,
    }),
    rateLimit({ ...common, limit: opts.perIp }),
  ];
}

authRouter.use(
  ...authRateLimiters(config.isTest ? { failuresPerAccount: 1000, perIp: 10_000 } : { failuresPerAccount: 10, perIp: 300 }),
);

function startSession(req: Request, res: Response, status: number, recruiter: { id: string; email: string; session_version: number }) {
  const out = { id: recruiter.id, email: recruiter.email };
  if (req.query.mode === 'bearer') {
    res.status(status).json({ token: signToken(recruiter.id, recruiter.session_version), recruiter: out });
    return;
  }
  setSessionCookie(res, recruiter.id, recruiter.session_version);
  res.status(status).json({ recruiter: out });
}

// Logging out ends EVERY session of this recruiter (all browsers, all bearer tokens), not just this cookie:
// session_version goes up, and tokens carrying the old version are refused. (Before, a copied token kept working
// for the rest of its 8 hours after logout.)
authRouter.post('/logout', async (req, res) => {
  const who = await sessionOwner(req);
  if (who) await pool.query('UPDATE recruiters SET session_version = session_version + 1 WHERE id = $1', [who]);
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const { rows } = await pool.query('SELECT id, email FROM recruiters WHERE id = $1', [recruiterId(req)]);
  if (!rows[0]) {
    clearSessionCookie(res);
    throw new HttpError(401, 'Unauthorized');
  }
  res.json({ recruiter: rows[0] });
});

authRouter.post('/register', async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query(
      'INSERT INTO recruiters (email, password_hash) VALUES ($1, $2) RETURNING id, email, session_version',
      [email, hash],
    );
    startSession(req, res, 201, rows[0]);
  } catch (err: any) {
    if (err.code === '23505') throw new HttpError(409, 'Email already registered');
    throw err;
  }
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await pool.query(
    'SELECT id, email, password_hash, session_version FROM recruiters WHERE lower(email) = $1',
    [email],
  );
  const user = rows[0];
  // Same error for "no such user" and "wrong password" so attackers can't enumerate emails.
  const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!ok) throw new HttpError(401, 'Invalid email or password');
  startSession(req, res, 200, user);
});
