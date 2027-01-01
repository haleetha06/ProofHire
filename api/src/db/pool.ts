// One shared connection pool for the whole app. All SQL is parameterized ($1, $2...) to prevent SQL injection.
import { Pool, PoolClient } from 'pg';
import { config } from '../config';

export const pool = new Pool({ connectionString: config.databaseUrl });

// An idle pooled connection can be closed by the database (a restart, a failover, an idle timeout). pg then emits
// 'error' on the pool, and an EventEmitter 'error' with no listener throws and kills the whole API. The broken
// connection is already discarded by the pool and the next query opens a fresh one, so logging is all that's needed.
pool.on('error', (err) => {
  console.error('Database connection lost while idle (it will be replaced):', err.message);
});

/** Runs fn inside BEGIN/COMMIT; rolls back on any thrown error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
