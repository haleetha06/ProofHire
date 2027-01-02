// Builds the Express app (no listen() here, so tests can use it with supertest).
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config';
import { errorHandler } from './errors';
import { authRouter } from './routes/auth';
import { jobsRouter } from './routes/jobs';
import { assessmentsRouter } from './routes/assessments';
import { invitesRouter } from './routes/invites';
import { candidateRouter } from './routes/candidate';
import { resultsRouter } from './routes/results';
import { requireAuth } from './middleware/auth';

export function createApp() {
  const app = express();
  // Behind a load balancer (Render, Railway, Fly, nginx) the client IP is in X-Forwarded-For. Without this,
  // every user shares the proxy's IP and one rate-limit bucket: 20 logins would lock out the whole site.
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  // Nothing the API returns may be cached: it is per-person and changes by the second. (Firefox offline answered the
  // candidate page from its cache with an old "not started" copy and sent the candidate back to the Start screen.)
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // credentials: the web app may call the API directly (not through its /api proxy) and must send the cookie.
  app.use(cors({ origin: config.webOrigin, credentials: true, allowedHeaders: ['Content-Type', 'Authorization', 'X-ProofHire-CSRF'] }));
  // reviver: PostgreSQL text can't hold the NUL character (\u0000), so one pasted into an answer made saving and
  // submitting fail with a 500. It carries no meaning in text, so it is removed from every string on the way in.
  // limit: answers may be up to 50,000 characters (UTF-16 units). Written as \uXXXX escapes that is 6 bytes each,
  // about 300 KB, so the old 200kb limit rejected long non-English answers with a 413 before validation ran.
  app.use(express.json({ limit: '1mb', reviver: (_key, value) => (typeof value === 'string' ? value.replace(/\u0000/g, '') : value) }));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/auth', authRouter);
  // Public candidate routes (secret token in the URL instead of a JWT).
  app.use('/public', candidateRouter);
  // Recruiter routes require a JWT. Auth is mounted on these prefixes only, so an unknown URL is a 404, not a 401.
  app.use(['/jobs', '/invites', '/criterion-scores', '/submissions'], requireAuth);
  app.use('/jobs', jobsRouter, assessmentsRouter);
  app.use(invitesRouter, resultsRouter);

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
