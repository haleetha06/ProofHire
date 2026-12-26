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

export function signToken(recruiterId: string): string {
  return jwt.sign({ sub: recruiterId }, config.jwtSecret, { expiresIn: `${SESSION_HOURS}h`, algorithm: 'HS256' });
}

const cookieOptions = () => ({
  httpOnly: true,
  secure: config.isProduction, // HTTPS only in production; localhost dev runs on http
  sameSite: 'lax' as const,
  path: '/',
});

export function setSessionCookie(res: Response, recruiterId: string) {
  res.cookie(SESSION_COOKIE, signToken(recruiterId), { ...cookieOptions(), maxAge: SESSION_HOURS * 3600 * 1000 });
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

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  const cookie = bearer ? '' : readCookie(req, SESSION_COOKIE) ?? '';
  if (cookie && !SAFE_METHODS.has(req.method) && req.get(CSRF_HEADER) !== '1') {
    res.status(403).json({ error: 'Missing CSRF header' });
    return;
  }
  try {
    const payload = jwt.verify(bearer || cookie, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string') throw new Error('bad sub');
    req.recruiterId = payload.sub;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

/** Use inside handlers that are behind requireAuth. */
export function recruiterId(req: Request): string {
  if (!req.recruiterId) throw new Error('requireAuth missing');
  return req.recruiterId;
}
