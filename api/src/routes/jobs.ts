// Job CRUD (create, list, get). All queries are scoped by recruiter_id.
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { recruiterId } from '../middleware/auth';
import { getOwnedJob, idParam } from '../db/ownership';

const jobBody = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(10).max(10000),
});

export const jobsRouter = Router();

jobsRouter.post('/', async (req, res) => {
  const { title, description } = jobBody.parse(req.body);
  const { rows } = await pool.query(
    'INSERT INTO jobs (recruiter_id, title, description) VALUES ($1, $2, $3) RETURNING id, title, description, created_at',
    [recruiterId(req), title, description],
  );
  res.status(201).json(rows[0]);
});

jobsRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT j.id, j.title, j.created_at, a.status AS assessment_status
       FROM jobs j LEFT JOIN assessments a ON a.job_id = j.id
      WHERE j.recruiter_id = $1 ORDER BY j.created_at DESC`,
    [recruiterId(req)],
  );
  res.json(rows);
});

jobsRouter.get('/:id', async (req, res) => {
  res.json(await getOwnedJob(recruiterId(req), idParam(req.params.id)));
});
