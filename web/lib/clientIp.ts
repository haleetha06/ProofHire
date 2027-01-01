// Works out the browser's address for the /api proxy (see proxy.ts), so the API can rate-limit per person.
//
// Next.js fills X-Forwarded-For only when it is missing, so whatever a browser sends arrives untouched. The only
// entries worth believing are the ones added by proxies WE run in front of this app (a platform edge such as
// Vercel's, Render's or Fly's). Each of those appends the address it saw, so with N trusted proxies the real client
// is the Nth entry from the right; anything further left was written by the client and may be fake.
import { isIP } from 'node:net';

/** The client address, or null when it can't be known safely (no trusted proxy, or a short or garbled header). */
export function clientIpFrom(xForwardedFor: string | null, trustedHops: number): string | null {
  if (!xForwardedFor || !Number.isInteger(trustedHops) || trustedHops < 1) return null;
  const entries = xForwardedFor.split(',').map((e) => e.trim()).filter(Boolean);
  if (entries.length < trustedHops) return null;
  const ip = entries[entries.length - trustedHops];
  return isIP(ip) ? ip : null;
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
