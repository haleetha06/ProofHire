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

/**
 * Runs fn inside BEGIN/COMMIT; rolls back on any thrown error.
 *
 * While the client is checked out it is not covered by the pool's idle listener, so a connection the database drops
 * mid-transaction (restart, failover, pg_terminate_backend) emitted 'error' with no listener and killed the process.
 * Now: a listener is attached for as long as the client is in use; a client that errored (or whose ROLLBACK failed)
 * is destroyed on release instead of going back into the pool; and a failed ROLLBACK never replaces the error that
 * caused it, so the caller and the logs see what actually went wrong.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  const onError = (err: Error) => {
    broken ??= err;
    console.error('Database connection lost during a transaction:', err.message);
  };
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      broken ??= rollbackErr as Error; // the connection is unusable; the ORIGINAL error is the one to report
    }
    throw err;
  } finally {
    client.off('error', onError);
    // release(err) destroys the client; release() would hand a dead connection to the next caller.
    client.release(broken);
  }
}
