// Works out the browser's address for the /api proxy (see proxy.ts), so the API can rate-limit per person.
//
// Next.js fills X-Forwarded-For only when it is missing, so whatever a browser sends arrives untouched. The only
// entries worth believing are the ones added by proxies WE run in front of this app (a platform edge such as
// Vercel's, Render's or Fly's). Each of those appends the address it saw, so with N trusted proxies the real client
// is the Nth entry from the right; anything further left was written by the client and may be fake.
// No node:net here: Next also bundles this file for the Edge runtime (instrumentation), where it isn't available.
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** True for a plain IPv4 or IPv6 address (no port, no brackets, no zone). */
export function isIpAddress(s: string): boolean {
  if (IPV4.test(s)) return true;
  if (!s.includes(':') || !/^[0-9a-fA-F:.]+$/.test(s)) return false;
  try {
    return new URL(`http://[${s}]/`).hostname.length > 2; // the URL parser validates IPv6 syntax
  } catch {
    return false;
  }
}

/** The client address, or null when it can't be known safely (no trusted proxy, or a short or garbled header). */
export function clientIpFrom(xForwardedFor: string | null, trustedHops: number): string | null {
  if (!xForwardedFor || !Number.isInteger(trustedHops) || trustedHops < 1) return null;
  const entries = xForwardedFor.split(',').map((e) => e.trim()).filter(Boolean);
  if (entries.length < trustedHops) return null;
  const ip = entries[entries.length - trustedHops];
  return isIpAddress(ip) ? ip : null;
}

export const CLIENT_IP_HEADER = 'x-proofhire-client-ip';
export const PROXY_KEY_HEADER = 'x-proofhire-proxy-key';

/**
 * The headers to send upstream: the incoming ones without any client-supplied proxy headers, plus the vouched-for
 * client address when both a secret and a trustworthy address exist.
 */
export function upstreamHeaders(incoming: Headers, env: { secret?: string; hops?: string }): Headers {
  const out = new Headers(incoming);
  out.delete(CLIENT_IP_HEADER);
  out.delete(PROXY_KEY_HEADER);
  const ip = clientIpFrom(incoming.get('x-forwarded-for'), Number(env.hops ?? 0));
  if (env.secret && ip) {
    out.set(CLIENT_IP_HEADER, ip);
    out.set(PROXY_KEY_HEADER, env.secret);
  }
  return out;
}

/**
 * A production warning when only one of PROXY_SHARED_SECRET and TRUSTED_PROXY_HOPS is set. Either way no client
 * address is forwarded, so the API sees every browser as the web server's single address: all web users then share
 * one set of per-address limits (10 sign-ups an hour for the whole site). Returns null when the pair is consistent.
 */
export function proxyConfigWarning(env: { secret?: string; hops?: string }): string | null {
  const hasSecret = !!env.secret;
  const hops = Number(env.hops);
  const hasHops = !!env.hops && Number.isInteger(hops) && hops >= 1;
  if (hasSecret === hasHops) return null;
  const missing = hasSecret
    ? `TRUSTED_PROXY_HOPS is ${env.hops ? `invalid ("${env.hops}")` : 'not set'} (set it to the number of proxies in front of this app, usually 1)`
    : 'PROXY_SHARED_SECRET is not set (use the same value as the API)';
  return (
    `ProofHire web: PROXY_SHARED_SECRET and TRUSTED_PROXY_HOPS must be set together, but ${missing}. ` +
    'Until both are set, no client address reaches the API, so every web user shares one address: ' +
    'one rate-limit bucket, including the limit of 10 sign-ups an hour for the whole site.'
  );
}
