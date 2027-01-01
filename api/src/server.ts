import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { drainEvaluations, sweepEvaluations } from './evaluation/store';
import { autoSubmitExpired } from './session/autosubmit';

const SWEEP_MS = 60_000;

/** Recovers evaluations interrupted by a restart and turns expired drafts into submissions. */
async function sweep() {
  try {
    await autoSubmitExpired({ all: true });
    await sweepEvaluations();
  } catch (err) {
    console.error('Background sweep failed:', (err as Error).message);
  }
}

if (config.isProduction && !config.trustProxy) {
  console.warn('TRUST_PROXY is not set. If a load balancer sits in front of this API, set TRUST_PROXY=1 so direct API callers are limited by their own address.');
}
if (config.isProduction && !config.proxySharedSecret) {
  console.warn('PROXY_SHARED_SECRET is not set. Every browser reaches the API through the web proxy, so rate limits will treat all of them as one address. Set the same secret in the API and the web app.');
}

const server = createApp().listen(config.port, () => {
  console.log(`ProofHire API on http://localhost:${config.port}`);
  void sweep();
});
const timer = setInterval(sweep, SWEEP_MS);

// Graceful shutdown: stop accepting requests, give in-progress evaluations a short grace period, hand the rest
// back to the queue, close the pool.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    server.close();
    await drainEvaluations();
    await pool.end();
    process.exit(0);
  });
}
