// Empties the e2e database before a run. Refuses any database whose name doesn't end in _e2e, so it can never
// wipe the demo, scratch or test databases.
import pg from 'pg';
import { E2E } from './env';

export default async function globalSetup() {
  const name = new URL(E2E.databaseUrl).pathname.slice(1);
  if (!name.endsWith('_e2e')) throw new Error(`Refusing to empty "${name}": the e2e database name must end in _e2e`);
  const c = new pg.Client(E2E.databaseUrl);
  await c.connect();
  const { rows } = await c.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`);
  if (rows.length) await c.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await c.end();
}
