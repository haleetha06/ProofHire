// Verifies "Authorization: Bearer <jwt>" and attaches the recruiter's id to the request.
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

export function signToken(recruiterId: string): string {
  return jwt.sign({ sub: recruiterId }, config.jwtSecret, { expiresIn: '8h', algorithm: 'HS256' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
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
