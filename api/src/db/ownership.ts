// Data-isolation helpers. EVERY recruiter route loads its resources through these,
// so a recruiter can only ever see rows they own. Not-owned and not-found both return 404
// (we don't reveal that another recruiter's resource exists).
import { z } from 'zod';
import { PoolClient } from 'pg';
import { pool } from './pool';
import { notFound } from '../errors';

type Db = Pick<PoolClient, 'query'>;

/** Validates a URL id; invalid UUIDs are treated as "not found". */
export function idParam(value: unknown): string {
  const parsed = z.string().uuid().safeParse(value);
  if (!parsed.success) throw notFound();
  return parsed.data;
}

export async function getOwnedJob(recruiterId: string, jobId: string, db: Db = pool) {
  const { rows } = await db.query(
    'SELECT id, title, description, created_at FROM jobs WHERE id = $1 AND recruiter_id = $2',
    [jobId, recruiterId],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}
