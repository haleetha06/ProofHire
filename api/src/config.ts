// Central place for configuration. Reads env vars once and fails fast if required ones are missing.
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see .env.example)`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  llmModel: process.env.LLM_MODEL || 'claude-opus-5-5',
  isTest: process.env.NODE_ENV === 'test',
  // Candidates get this many extra seconds after the deadline (network latency etc.).
  submitGraceSeconds: 30,
};
