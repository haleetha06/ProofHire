import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

/** Throw this from any route to send a specific HTTP status + message. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const notFound = () => new HttpError(404, 'Not found');

/** Express 5 forwards errors thrown in async handlers here. */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Invalid request', details: err.issues });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  // Malformed JSON body from express.json()
  if (err instanceof SyntaxError && 'body' in (err as object)) {
    return res.status(400).json({ error: 'Malformed JSON' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}
