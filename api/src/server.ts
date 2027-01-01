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
  console.warn('TRUST_PROXY is not set. If a load balancer sits in front of this API, set TRUST_PROXY=1 so per-IP flood limits see client IPs (login limits are per account and unaffected).');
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
