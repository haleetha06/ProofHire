// A database connection dropped in the middle of withTransaction must fail that call, not the process.
import { Client } from 'pg';
import { resetDb, pool, closeDb } from './helpers';
import { withTransaction } from '../src/db/pool';
import { config } from '../src/config';

beforeEach(resetDb);
afterAll(closeDb);

async function terminate(pid: number) {
  const admin = new Client({ connectionString: config.databaseUrl });
  await admin.connect();
  await admin.query('SELECT pg_terminate_backend($1)', [pid]);
  await admin.end();
}

describe('#2 a connection dropped mid-transaction is an error, not a crash', () => {
  it('rejects with the original error, discards the broken client, and the pool keeps working', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on('uncaughtException', onUncaught);
    let pid = 0;
    try {
      const run = withTransaction(async (db) => {
        pid = (await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        setTimeout(() => void terminate(pid), 200);
        await db.query('SELECT pg_sleep(5)');
        return 'should not get here';
      });
      // The original error (the server ended the connection), not a ROLLBACK failure on the dead client.
      await expect(run).rejects.toThrow(/terminat/i);
      await new Promise((r) => setTimeout(r, 200));
      expect(uncaught).toEqual([]);
      // The broken client went back to the pool destroyed: the next queries run on fresh connections.
      for (let i = 0; i < 5; i++) {
        const other = (await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        expect(other).not.toBe(pid);
      }
      expect(await withTransaction(async (db) => (await db.query('SELECT 1 AS ok')).rows[0].ok)).toBe(1);
    } finally {
      process.off('uncaughtException', onUncaught);
      logged.mockRestore();
    }
  });
});
