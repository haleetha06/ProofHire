// The address of the person behind a request, for rate limits.
//
// Browsers reach this API through the web app's /api proxy, so every request arrives from the web server's own
// address. If limits were keyed on that, all recruiters would share one bucket and one attacker's failed logins would
// lock out everyone. The web proxy therefore sends the client's address in X-ProofHire-Client-IP, together with a
// shared secret (PROXY_SHARED_SECRET) that only the web server knows.
//
// The header is believed ONLY when the secret matches. A client talking to the API directly can send any
// X-ProofHire-Client-IP or X-Forwarded-For it likes; without the secret it is keyed on its real connection address
// (req.ip, which honours TRUST_PROXY for a load balancer in front of the API).
import { timingSafeEqual } from 'crypto';
import { isIP } from 'net';
import { Request } from 'express';
import { config } from '../config';

export const CLIENT_IP_HEADER = 'x-proofhire-client-ip';
export const PROXY_KEY_HEADER = 'x-proofhire-proxy-key';

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientIp(req: Request): string {
  const secret = config.proxySharedSecret;
  if (secret) {
    const key = req.get(PROXY_KEY_HEADER);
    const forwarded = req.get(CLIENT_IP_HEADER)?.trim();
    if (key && forwarded && isIP(forwarded) && sameSecret(key, secret)) return forwarded;
  }
  return req.ip ?? req.socket.remoteAddress ?? '';
}
