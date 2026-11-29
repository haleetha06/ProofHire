// Runs once before all tests: make sure the test DB schema is up to date.
import dotenv from 'dotenv';
import { runMigrations } from '../src/db/migrate';

export default async function () {
  dotenv.config({ quiet: true });
  await runMigrations(process.env.TEST_DATABASE_URL!);
}
