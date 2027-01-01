// Tiny fetch wrapper: sends/receives JSON, turns API errors into thrown Errors, and handles the session.
//
// The recruiter session is an httpOnly cookie set by the API: this code never sees or stores a token, so an XSS
// bug can't steal one. Requests go to /api/* (proxied to the API by next.config.ts), so the cookie is first-party.
// Writes carry the X-ProofHire-CSRF header the API requires for cookie-authenticated requests.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '/api';

type Options = { method?: string; body?: unknown; auth?: boolean };
type ApiErrorBody = { error?: string; details?: { path?: (string | number)[]; message: string }[] };

/** A non-2xx API answer. `status` lets callers tell "not found" from "the server is down" (0 = no answer at all). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Full page load to /login: also drops any in-memory state from the old session (intentional, not router.push). */
function goToLogin() {
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is the point here
  window.location.href = '/login';
}

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (method !== 'GET') headers['X-ProofHire-CSRF'] = '1';
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const data: ApiErrorBody = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (res.status === 401 && options.auth !== false && typeof window !== 'undefined') goToLogin();
  if (!res.ok) {
    const details = Array.isArray(data.details)
      ? ': ' + data.details.map((d) => `${(d.path ?? []).join('.')} ${d.message}`).join('; ')
      : '';
    throw new ApiError((data.error ?? `Request failed (${res.status})`) + details, res.status);
  }
  return data as T;
}

/** Ends the session (the API clears the httpOnly cookie) and goes to the login page. */
export async function logout() {
  try {
    await api('/auth/logout', { method: 'POST', auth: false });
  } finally {
    goToLogin();
  }
}
