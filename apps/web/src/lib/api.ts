export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  request_id?: string;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = payload.code;
    if (payload.details) this.details = payload.details;
    if (payload.request_id) this.requestId = payload.request_id;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let payload: ApiErrorPayload = {
      code: 'INTERNAL_ERROR',
      message: `Request failed with status ${res.status}`,
    };
    try {
      const json = (await res.json()) as { error?: ApiErrorPayload };
      if (json.error) {
        payload = json.error;
      }
    } catch {
      // ignore parse failure
    }
    throw new ApiClientError(res.status, payload);
  }

  return (await res.json()) as T;
}
