import fs from 'fs';
import path from 'path';
import { Client } from 'pg';

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

/**
 * Candidates answer in any language. A non-UTF-8 database (createdb on Windows defaults to WIN1252) can't store
 * Japanese, Arabic, Hindi or even an emoji, and their submit would fail with a 500. Refuse to run on one.
 */
async function assertUtf8(client: Client): Promise<void> {
  const { rows } = await client.query('SHOW server_encoding');
  const enc = String(rows[0].server_encoding).toUpperCase();
  if (enc !== 'UTF8') {
    const db = (await client.query('SELECT current_database() AS d')).rows[0].d;
    throw new Error(
      `Database "${db}" uses ${enc} encoding, so answers in many languages can't be stored. ` +
        `Recreate it as UTF-8: createdb -E UTF8 -T template0 ${db}`,
    );
  }
}

/** Applies any not-yet-applied .sql files. Returns the names it applied. */
export async function runMigrations(connectionString: string): Promise<string[]> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await assertUtf8(client);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const done = new Set(
      (await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`${file}: ${(err as Error).message}`);
      }
    }
    return applied;
  } finally {
    await client.end();
  }
}
