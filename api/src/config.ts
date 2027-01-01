// Central place for configuration. Reads env vars once and fails fast if required ones are missing.
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see .env.example)`);
  return v;
}

const isProduction = process.env.NODE_ENV === 'production';

function jwtSecret(): string {
  const secret = required('JWT_SECRET');
  // A short or placeholder secret makes every recruiter token forgeable. Refuse to run like that in production.
  if (isProduction && (secret.length < 32 || /change-me/i.test(secret))) {
    throw new Error('JWT_SECRET must be a random string of at least 32 characters in production');
  }
  return secret;
}

/**
 * TRUST_PROXY: how many proxy hops sit in front of the API (1 on Render/Railway/Fly/Heroku). Unset or 0 = none.
 * "true" is rejected on purpose: Express would then trust EVERY X-Forwarded-For entry, so any client could
 * pick its own IP and walk around the login rate limit.
 */
export function parseTrustProxy(raw: string | undefined): number | false {
  const v = raw?.trim().toLowerCase();
  if (!v || v === 'false' || v === '0') return false;
  if (v === 'true') throw new Error('TRUST_PROXY=true would let clients spoof their IP. Set the number of proxy hops instead, e.g. TRUST_PROXY=1');
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error('TRUST_PROXY must be a proxy hop count between 1 and 10');
  return n;
}

/**
 * PROXY_SHARED_SECRET: shared with the web app's /api proxy, which uses it to vouch for the client address it
 * forwards (see middleware/clientIp.ts). Unset = the forwarded address is never believed.
 */
function proxySharedSecret(): string {
  const v = process.env.PROXY_SHARED_SECRET ?? '';
  if (v && v.length < 32) throw new Error('PROXY_SHARED_SECRET must be at least 32 random characters');
  return v;
}

/** Max background AI evaluations running at once in this process (protects the provider's rate limit). */
function evalConcurrency(): number {
  const n = Number(process.env.EVAL_CONCURRENCY ?? 4);
  if (!Number.isInteger(n) || n < 1) throw new Error('EVAL_CONCURRENCY must be a positive integer');
  return n;
}

function parseEffort(v: string | undefined): 'low' | 'medium' | 'high' | 'xhigh' | 'max' {
  const ok = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
  if (!v) return 'high';
  if ((ok as readonly string[]).includes(v)) return v as (typeof ok)[number];
  throw new Error(`LLM_EFFORT must be one of ${ok.join(', ')}`);
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: jwtSecret(),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  proxySharedSecret: proxySharedSecret(),
  evalConcurrency: evalConcurrency(),
  // Pause before new AI calls after the provider says "slow down" (when it gives no Retry-After). Short in tests.
  evalCooldownMs: process.env.NODE_ENV === 'test' ? 50 : 10_000,
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  llmModel: process.env.LLM_MODEL || 'claude-opus-5-5',
  llmEffort: parseEffort(process.env.LLM_EFFORT),
  isTest: process.env.NODE_ENV === 'test',
  isProduction,
  // Email: Resend when a key is set; otherwise logged to the console in development (see src/email).
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'ProofHire <onboarding@resend.dev>',
  // An invite link that is never opened stops working after this many days (a started session is unaffected).
  inviteExpiryDays: 14,
  // Candidates get this many extra seconds after the deadline (network latency etc.).
  submitGraceSeconds: 30,
};
