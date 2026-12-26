import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { settleEvaluations, sweepEvaluations } from './evaluation/store';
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
  console.warn('TRUST_PROXY is not set. If this API runs behind a proxy or load balancer, login rate limits will treat all users as one IP. Set TRUST_PROXY=1.');
}

const server = createApp().listen(config.port, () => {
  console.log(`ProofHire API on http://localhost:${config.port}`);
  void sweep();
});
const timer = setInterval(sweep, SWEEP_MS);

// Graceful shutdown: stop accepting requests, let running evaluations finish, close the pool.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    server.close();
    await settleEvaluations();
    await pool.end();
    process.exit(0);
  });
}
