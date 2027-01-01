// Tiny fetch wrapper: adds the JWT, sends/receives JSON, and turns API errors into thrown Errors.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const TOKEN_KEY = 'proofhire_token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable (private mode) */
  }
}

type Options = { method?: string; body?: unknown; auth?: boolean };

export async function api<T = any>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.auth !== false) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && options.auth !== false && typeof window !== 'undefined') {
    setToken(null);
    window.location.href = '/login';
  }
  if (!res.ok) {
    const details = Array.isArray(data.details)
      ? ': ' + data.details.map((d: any) => `${(d.path ?? []).join('.')} ${d.message}`).join('; ')
      : '';
    throw new Error((data.error ?? `Request failed (${res.status})`) + details);
  }
  return data as T;
}
