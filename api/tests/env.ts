// Runs before each test file loads any app code: point the app at the TEST database and force the mock LLM.
import dotenv from 'dotenv';
dotenv.config({ quiet: true });
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required for tests');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ANTHROPIC_API_KEY = ''; // tests never call a real LLM
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
