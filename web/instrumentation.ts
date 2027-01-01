// Runs once when the Next.js server starts. Used only to catch a half-configured /api proxy in production
// (see proxyConfigWarning in lib/clientIp.ts and "Deploying" in the README).
import { proxyConfigWarning } from '@/lib/clientIp';

export function register() {
  if (process.env.NODE_ENV !== 'production') return;
  const warning = proxyConfigWarning({ secret: process.env.PROXY_SHARED_SECRET, hops: process.env.TRUSTED_PROXY_HOPS });
  if (warning) console.warn(`\n⚠ ${warning}\n`);
}
