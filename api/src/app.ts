// Builds the Express app (no listen() here, so tests can use it with supertest).
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config';
import { errorHandler } from './errors';
import { authRouter } from './routes/auth';
import { jobsRouter } from './routes/jobs';
import { assessmentsRouter } from './routes/assessments';
import { requireAuth } from './middleware/auth';

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: config.webOrigin }));
  app.use(express.json({ limit: '200kb' }));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/auth', authRouter);
  // Everything below requires a recruiter JWT.
  app.use('/jobs', requireAuth, jobsRouter, assessmentsRouter);

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
