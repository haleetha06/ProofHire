-- Rate-limit retries get their own budget. `attempts` keeps counting every claim (it is the worker's claim token and
-- must never go backwards); `transient_attempts` counts provider "slow down" errors since the last recruiter retry,
-- so pressing Retry gives the evaluation a fresh set of tries instead of failing on the first 429.
ALTER TABLE evaluations ADD COLUMN transient_attempts INTEGER NOT NULL DEFAULT 0;
