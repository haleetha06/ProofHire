import type { NextConfig } from "next";

// The browser talks to the API through this app's own /api/* path. The session cookie then belongs to the web
// app's domain (first-party), so it works even when the API is hosted on a different domain, and no CORS is needed.
// API_ORIGIN is read on the server at build/start time; it is never exposed to the browser.
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:4000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  // The browser tests (e2e/) build a second copy pointed at their own API; this keeps it apart from .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/:path*` }];
  },
};

export default nextConfig;
