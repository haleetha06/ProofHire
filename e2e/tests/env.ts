// Where the e2e copy of the app lives. Test data only: every address is @example.com.
export const E2E = {
  web: 'http://localhost:3100',
  api: 'http://localhost:4100',
  databaseUrl: process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5544/proofhire_e2e',
  proxySecret: 'e2e-only-proxy-secret-0123456789abcdef',
};
