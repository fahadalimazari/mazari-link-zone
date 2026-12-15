const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

// Kept strictly in JS memory (never written to localStorage/sessionStorage)
// so separate Frontend & Backend URLs authenticate reliably even if cross-site cookies are blocked.
let inMemoryAdminToken: string | null = null;

export function setAdminAuthToken(token: string | null | undefined) {
  inMemoryAdminToken = token && token.trim() ? token.trim() : null;
}

export function clearAdminAuthToken() {
  inMemoryAdminToken = null;
}

export function getApiBaseUrl(): string {
  return rawBaseUrl;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return rawBaseUrl ? `${rawBaseUrl}${normalizedPath}` : normalizedPath;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || {});

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
  }

  if (inMemoryAdminToken && path.startsWith('/api/admin') && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  }

  return fetch(apiUrl(path), {
    ...init,
    method,
    headers,
    credentials: 'include',
  });
}
