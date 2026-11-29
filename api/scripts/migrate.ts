// Applies migrations/*.sql in filename order, each in its own transaction.
// Usage: npm run migrate   (uses DATABASE_URL)
import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import { runMigrations } from '../src/db/migrate';

runMigrations(process.env.DATABASE_URL!)
  .then((applied) => {
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Already up to date');
  })
  .catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
