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
import { clientIp } from '../middleware/clientIp';

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72), // bcrypt only uses the first 72 bytes
});


// Brute-force protection. Every limit is keyed on the client address from clientIp(), which believes the web
// proxy's forwarded address only when it carries the shared secret (see middleware/clientIp.ts). Without that, every
// browser arrives from the web server's address and all recruiters would share one bucket.
//
// Login: a tight limit per account AND address, plus a loose one per account from anywhere. With only a per-account
// limit, anyone who knew a recruiter's email could lock them out with ten wrong passwords; now a stranger elsewhere
// only locks out themselves, and the account-wide cap still stops guessing spread over many addresses. Only failed
// attempts count. These limiters sit on the login ROUTE, so every spelling Express routes there (/auth/LOGIN,
// /auth/login/) is limited too. (They used to match req.path against "/login", which "/LOGIN" walked around.)
//
// Register: every attempt counts, successful or not, so nobody can create accounts in bulk.
// Everything else under /auth: a loose flood guard on failures per address.
export type AuthLimits = {
  failuresPerAccount: number;
  failuresPerAccountAnywhere?: number;
  registrationsPerIp: number;
  perIp: number;
};

const WINDOW = 15 * 60 * 1000;
const common = { windowMs: WINDOW, standardHeaders: true as const, legacyHeaders: false };
// The key is our own clientIp(), so express-rate-limit's X-Forwarded-For sanity check does not apply: the web
// proxy always sends that header and we deliberately ignore it.
const validate = { xForwardedForHeader: false };
const addr = (req: Request) => ipKeyGenerator(clientIp(req));
const email = (req: Request) =>
  typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
const loginMessage = { error: 'Too many failed login attempts for this account. Try again in 15 minutes.' };

export function loginLimiters(l: AuthLimits) {
  return [
    rateLimit({
      ...common, validate, skipSuccessfulRequests: true,
      limit: l.failuresPerAccount,
      keyGenerator: (req) => (email(req) ? `acct:${email(req)}|ip:${addr(req)}` : `ip:${addr(req)}`),
      message: loginMessage,
    }),
    rateLimit({
      ...common, validate, skipSuccessfulRequests: true,
      limit: l.failuresPerAccountAnywhere ?? l.failuresPerAccount * 5,
      skip: (req) => !email(req),
      keyGenerator: (req) => `acct:${email(req)}`,
      message: loginMessage,
    }),
  ];
}

export function registerLimiter(l: AuthLimits) {
  return rateLimit({
    ...common, validate, windowMs: 60 * 60 * 1000,
    limit: l.registrationsPerIp,
    keyGenerator: (req) => `reg:${addr(req)}`,
    message: { error: 'Too many sign-ups from this network. Try again in an hour.' },
  });
}

export function floodLimiter(l: AuthLimits) {
  return rateLimit({ ...common, validate, skipSuccessfulRequests: true, limit: l.perIp, keyGenerator: (req) => `ip:${addr(req)}` });
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = config.isTest
  ? { failuresPerAccount: 1000, registrationsPerIp: 100_000, perIp: 10_000 }
  : { failuresPerAccount: 10, failuresPerAccountAnywhere: 50, registrationsPerIp: 10, perIp: 300 };

export function createAuthRouter(limits: AuthLimits = DEFAULT_AUTH_LIMITS) {
  const authRouter = Router();
  authRouter.use(floodLimiter(limits));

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

  authRouter.post('/register', registerLimiter(limits), async (req, res) => {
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

  authRouter.post('/login', ...loginLimiters(limits), async (req, res) => {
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

  return authRouter;
}

export const authRouter = createAuthRouter();
