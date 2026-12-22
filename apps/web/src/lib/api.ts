const TOKEN_KEY = 'bot_admin_token';
export const AUTH_LOGOUT_EVENT = 'botdesk:auth-logout';

let redirectingToLogin = false;

function tokenClaims(token: string) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    return JSON.parse(atob(padded)) as { exp?: number; sid?: string };
  } catch {
    return null;
  }
}

export function parseJwtExpMs(token: string): number | null {
  const exp = tokenClaims(token)?.exp;
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
}

export function currentSessionId() {
  const token = getAuthToken();
  return token ? tokenClaims(token)?.sid : undefined;
}

export function isTokenExpired(token: string | null, skewMs = 5000): boolean {
  if (!token) return true;
  const expMs = parseJwtExpMs(token);
  if (!expMs) return true;
  return Date.now() >= expMs - skewMs;
}

export function getAuthToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  if (isTokenExpired(token)) {
    localStorage.removeItem(TOKEN_KEY);
    return null;
  }
  return token;
}

export function hasRawStoredToken(): boolean {
  return Boolean(localStorage.getItem(TOKEN_KEY));
}

export function setAuthToken(token: string | null) {
  redirectingToLogin = false;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function forceLogout(reason: 'expired' | 'manual' = 'expired') {
  localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT, { detail: { reason } }));
  if (window.location.pathname !== '/login' && !redirectingToLogin) {
    redirectingToLogin = true;
    const target = reason === 'expired' ? '/login?expired=1' : '/login';
    window.location.replace(target);
  }
}

export class ApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const isLoginCall = path.startsWith('/auth/login');
  const rawToken = localStorage.getItem(TOKEN_KEY);

  if (!isLoginCall && rawToken && isTokenExpired(rawToken)) {
    forceLogout('expired');
    throw new Error('Phiên đăng nhập đã hết hạn');
  }

  const token = isLoginCall ? null : getAuthToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  if (token && token !== localStorage.getItem(TOKEN_KEY)) throw new Error('Phiên đăng nhập đã thay đổi.');
  if (res.status === 401 && !isLoginCall) {
    forceLogout('expired');
    throw new Error('Phiên đăng nhập hết hạn');
  }

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const msg =
      data?.message && Array.isArray(data.message)
        ? data.message.join(', ')
        : data?.message || `Lỗi HTTP ${res.status}`;
    throw new ApiError(msg, typeof data?.code === 'string' ? data.code : undefined);
  }

  return data as T;
}

export async function apiDownloadCsv(path: string, fallbackFilename: string) {
  const rawToken = localStorage.getItem(TOKEN_KEY);
  if (rawToken && isTokenExpired(rawToken)) {
    forceLogout('expired');
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const token = getAuthToken();
  const res = await fetch(`/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (token && token !== localStorage.getItem(TOKEN_KEY)) throw new Error('Phiên đăng nhập đã thay đổi.');
  if (res.status === 401) {
    forceLogout('expired');
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  if (!res.ok) {
    throw new Error(`Không thể xuất tệp CSV (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') ?? '';
  const match = disp.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
