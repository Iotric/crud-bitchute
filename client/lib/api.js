const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || '';
let csrfToken = '';
let onUnauthorized = null;

export function apiResourceUrl(path) {
  const base = API_BASE_URL || window.location.origin;
  return new URL(path, base).toString();
}

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export function clearCsrfToken() {
  csrfToken = '';
}

export async function loadAuthConfig() {
  const res = await fetch(`${API_BASE_URL}/api/auth/config`, {
    credentials: 'include',
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Could not load authentication configuration.');
  csrfToken = data.csrf;
  return data;
}

export async function api(path, { method = 'GET', body, skipAuthRedirect = false, idempotencyKey } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (!['GET', 'HEAD'].includes(method)) {
    if (!csrfToken) await loadAuthConfig();
    headers['x-csrf-token'] = csrfToken;
  }

  let res;
  try {
    res = await fetch(`${API_BASE_URL}/api${path}`, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !skipAuthRedirect && onUnauthorized) onUnauthorized();
    const error = new Error(data.message || data.error || 'Something went wrong. Please try again.');
    error.status = res.status;
    throw error;
  }
  return data;
}
