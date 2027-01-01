// Recruiter authentication.
//
// Browsers use an httpOnly session cookie: page JavaScript can never read it, so an XSS bug can't steal a session
// (localStorage tokens could be). Because a cookie is sent automatically, every state-changing request that relies
// on it must also carry the X-ProofHire-CSRF header. Other sites can't add a custom header without a CORS
// preflight, which this API only allows for WEB_ORIGIN, so forged cross-site requests are rejected.
//
// API clients and tests can still send "Authorization: Bearer <jwt>" (get one with POST /auth/login?mode=bearer).
// Bearer tokens are never sent automatically, so they need no CSRF check.
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { pool } from '../db/pool';

declare global {
  namespace Express {
    interface Request {
      recruiterId?: string;
    }
  }
}

export const SESSION_COOKIE = 'ph_session';
export const CSRF_HEADER = 'x-proofhire-csrf';
const SESSION_HOURS = 8;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `sv` is the recruiter's session_version when the token was issued; logout bumps it, which revokes the token. */
export function signToken(recruiterId: string, sessionVersion = 0): string {
  return jwt.sign({ sub: recruiterId, sv: sessionVersion }, config.jwtSecret, { expiresIn: `${SESSION_HOURS}h`, algorithm: 'HS256' });
}

const cookieOptions = () => ({
  httpOnly: true,
  secure: config.isProduction, // HTTPS only in production; localhost dev runs on http
  sameSite: 'lax' as const,
  path: '/',
});

export function setSessionCookie(res: Response, recruiterId: string, sessionVersion = 0) {
  res.cookie(SESSION_COOKIE, signToken(recruiterId, sessionVersion), { ...cookieOptions(), maxAge: SESSION_HOURS * 3600 * 1000 });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

/** Reads one cookie from the raw header (no cookie-parser dependency needed for a single value). */
export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function credentialsOf(req: Request) {
  const header = req.headers.authorization ?? '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  const cookie = bearer ? '' : readCookie(req, SESSION_COOKIE) ?? '';
  return { bearer, cookie };
}

/** The recruiter id of a valid, unrevoked token, else null. */
async function verifySession(token: string): Promise<string | null> {
  if (!token) return null;
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    return null;
  }
  if (typeof payload.sub !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.sub)) return null;
  const { rows } = await pool.query('SELECT session_version FROM recruiters WHERE id = $1', [payload.sub]);
  if (!rows[0] || rows[0].session_version !== (typeof payload.sv === 'number' ? payload.sv : 0)) return null;
  return payload.sub;
}

/**
 * For logout: whose session this request carries. A cookie needs the CSRF header here too, so another site can't
 * log a recruiter out of every device.
 */
export async function sessionOwner(req: Request): Promise<string | null> {
  const { bearer, cookie } = credentialsOf(req);
  if (cookie && req.get(CSRF_HEADER) !== '1') return null;
  return verifySession(bearer || cookie);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const { bearer, cookie } = credentialsOf(req);
  if (cookie && !SAFE_METHODS.has(req.method) && req.get(CSRF_HEADER) !== '1') {
    res.status(403).json({ error: 'Missing CSRF header' });
    return;
  }
  let id: string | null;
  try {
    id = await verifySession(bearer || cookie);
  } catch (err) {
    next(err);
    return;
  }
  if (!id) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  req.recruiterId = id;
  next();
}

/** Use inside handlers that are behind requireAuth. */
export function recruiterId(req: Request): string {
  if (!req.recruiterId) throw new Error('requireAuth missing');
  return req.recruiterId;
}
