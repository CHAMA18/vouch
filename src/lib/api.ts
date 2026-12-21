export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body && !isForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers,
    });
  } catch {
    throw new ApiError('Cannot reach the Vouch server. Check your connection and try again.', 0);
  }

  let data: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error || `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return data as T;
}

export function postJson<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  return api<T>(path, { method, body: JSON.stringify(body) });
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

// Sends unexpected browser errors to the monitored error_events table. Never throws.
export function reportClientError(error: unknown, extra: Record<string, unknown> = {}): void {
  if (typeof window === 'undefined') return;
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    const body = JSON.stringify({
      message: err.message.slice(0, 500),
      stack: (err.stack || '').slice(0, 4000),
      path: window.location.pathname.slice(0, 300),
      method: 'CLIENT',
      ...extra,
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon('/api/client-errors', new Blob([body], { type: 'application/json' }));
    } else {
      void fetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch { /* error reporting must never break the page */ }
}
