/**
 * Minimal fetch wrapper for the FlowTick `/v1` API.
 *
 * - All paths are RELATIVE (`/v1/...`) — same origin in prod, Vite proxy in dev.
 * - Injects `Authorization: Bearer <token>` and `X-Workspace-Id` when known.
 * - Unwraps the `{ error: { code, message } }` envelope into `ApiError`.
 *
 * Wave 1 swaps the MockDataSource for an ApiDataSource built on this client.
 */

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Thrown when the request never reached the server (backend down, CORS, DNS). */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('Network request failed');
    this.name = 'NetworkError';
    this.cause = cause;
  }
}

type TokenProvider = () => string | null;
type WorkspaceProvider = () => string | null;

let tokenProvider: TokenProvider = () => null;
let workspaceProvider: WorkspaceProvider = () => null;

/** Wire the auth layer in — called once at app bootstrap. */
export function configureApiClient(opts: {
  getToken: TokenProvider;
  getWorkspaceId: WorkspaceProvider;
}): void {
  tokenProvider = opts.getToken;
  workspaceProvider = opts.getWorkspaceId;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Bootstrap-exempt routes (`/v1/me`, `/v1/workspaces`) skip the workspace header. */
  skipWorkspaceHeader?: boolean;
  signal?: AbortSignal;
}

/**
 * Auth + workspace headers only, no JSON handling — for callers that need
 * `fetch` directly (e.g. streaming a response body that isn't a single JSON
 * payload). `apiFetch` below is built on this for the common JSON case.
 */
export function getAuthHeaders(opts: { skipWorkspaceHeader?: boolean } = {}): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = tokenProvider();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!opts.skipWorkspaceHeader) {
    const ws = workspaceProvider();
    if (ws) headers['X-Workspace-Id'] = ws;
  }
  return headers;
}

export async function apiFetch<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  const headers = getAuthHeaders({ skipWorkspaceHeader: opts.skipWorkspaceHeader });
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (err) {
    throw new NetworkError(err);
  }

  if (!res.ok) {
    let code = 'unknown';
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: { code?: string; message?: string } };
      if (payload.error) {
        code = payload.error.code ?? code;
        message = payload.error.message ?? message;
      }
    } catch {
      /* non-JSON error body — keep defaults */
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
