// Starts a throwaway Postgres on port 5544 for ProofHire tests. Keeps running until killed.
import EmbeddedPostgres from 'embedded-postgres';
import path from 'path';
import fs from 'fs';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), 'data');
const fresh = !fs.existsSync(dir);
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: 5544, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'] });
if (fresh) await pg.initialise();
await pg.start();
// UTF-8 explicitly: on Windows the cluster default is WIN1252, which can't store non-Latin answers.
const client = pg.getPgClient();
await client.connect();
for (const db of ['proofhire_test', 'proofhire_demo']) {
  try { await client.query(`CREATE DATABASE ${db} ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`); } catch { /* exists */ }
}
await client.end();
console.log('READY on 5544');
setInterval(() => {}, 1 << 30);
