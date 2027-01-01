// Runs before the /api/* rewrite in next.config.ts. It adds the browser's address (vouched for with a shared
// secret) to the request the API receives, and removes any copy of those headers a browser tried to send itself.
// Without this, every browser reaches the API from the web server's address, so per-address rate limits would put
// all recruiters in one bucket. See lib/clientIp.ts for which address is trusted and why.
import { NextResponse, type NextRequest } from 'next/server';
import { upstreamHeaders } from '@/lib/clientIp';

export function proxy(request: NextRequest) {
  const headers = upstreamHeaders(request.headers, {
    secret: process.env.PROXY_SHARED_SECRET,
    hops: process.env.TRUSTED_PROXY_HOPS,
  });
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: '/api/:path*' };
