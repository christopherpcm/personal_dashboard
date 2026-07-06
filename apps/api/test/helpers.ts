import { DEFAULT_DEV_JWT_SECRET, WORKSPACE_HEADER } from '@flowtick/shared';
import { startApiServer, type RunningServer, type StartOptions } from '../src/server';

export async function startTestServer(
  databaseUrl: string,
  overrides: Partial<StartOptions> = {},
): Promise<RunningServer> {
  return startApiServer({
    databaseUrl,
    port: 0,
    isProd: false,
    devJwtSecret: DEFAULT_DEV_JWT_SECRET,
    webDistDir: 'test-nonexistent-web-dist',
    ...overrides,
  });
}

export async function devLogin(baseUrl: string, email: string, displayName?: string) {
  const res = await fetch(`${baseUrl}/v1/dev/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, displayName }),
  });
  if (res.status !== 200) {
    throw new Error(`dev login failed: ${res.status} ${await res.text()}`);
  }
  const body = (await res.json()) as { token: string };
  return body.token;
}

export interface ApiResponse {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

export async function api(
  baseUrl: string,
  token: string | null,
  method: string,
  path: string,
  opts: { workspaceId?: string; body?: unknown } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (opts.workspaceId) headers[WORKSPACE_HEADER] = opts.workspaceId;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

export async function createWorkspaceViaApi(
  baseUrl: string,
  token: string,
  name: string,
): Promise<string> {
  const res = await api(baseUrl, token, 'POST', '/v1/workspaces', { body: { name } });
  if (res.status !== 201) {
    throw new Error(`create workspace failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.workspace.id as string;
}

export async function issueTicket(
  baseUrl: string,
  token: string,
  workspaceId: string,
): Promise<{ ticket: string; expiresInMs: number }> {
  const res = await api(baseUrl, token, 'POST', '/v1/events/ticket', { workspaceId });
  if (res.status !== 201) {
    throw new Error(`ticket failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

// ---------------------------------------------------------------------------
// Minimal SSE client over fetch (native EventSource lacks close introspection)
// ---------------------------------------------------------------------------

export interface SseFrame {
  id?: string;
  event?: string;
  data?: string;
  retryMs?: number;
  comment?: string;
}

export class SseTestClient {
  readonly frames: SseFrame[] = [];
  private waiters: Array<{
    predicate: (f: SseFrame) => boolean;
    resolve: (f: SseFrame) => void;
  }> = [];
  private controller = new AbortController();
  private closed = false;

  private constructor(readonly status: number) {}

  static async connect(url: string): Promise<SseTestClient> {
    const client = new SseTestClient(200);
    const res = await fetch(url, {
      headers: { accept: 'text/event-stream' },
      signal: client.controller.signal,
    });
    if (res.status !== 200 || !res.body) {
      client.closed = true;
      throw Object.assign(new Error(`SSE connect failed: ${res.status}`), {
        status: res.status,
        body: await res.text().catch(() => ''),
      });
    }
    void client.pump(res.body);
    return client;
  }

  private async pump(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const frame = parseSseBlock(block);
          if (frame) this.push(frame);
        }
      }
    } catch {
      // aborted / closed — fine
    }
  }

  private push(frame: SseFrame): void {
    this.frames.push(frame);
    this.waiters = this.waiters.filter((w) => {
      if (w.predicate(frame)) {
        w.resolve(frame);
        return false;
      }
      return true;
    });
  }

  /** Resolve with the first (past or future) frame matching the predicate. */
  waitFor(predicate: (f: SseFrame) => boolean, timeoutMs = 8000): Promise<SseFrame> {
    const existing = this.frames.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== wrapped);
        reject(
          new Error(
            `timed out waiting for SSE frame; saw: ${JSON.stringify(this.frames, null, 2)}`,
          ),
        );
      }, timeoutMs);
      const wrapped = (f: SseFrame) => {
        clearTimeout(timer);
        resolve(f);
      };
      this.waiters.push({ predicate, resolve: wrapped });
    });
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.controller.abort();
    }
  }
}

function parseSseBlock(block: string): SseFrame | null {
  const frame: SseFrame = {};
  let hasField = false;
  for (const line of block.split('\n')) {
    if (line === '') continue;
    if (line.startsWith(':')) {
      frame.comment = (frame.comment ?? '') + line.slice(1).trim();
      hasField = true;
      continue;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    switch (field) {
      case 'id':
        frame.id = value;
        hasField = true;
        break;
      case 'event':
        frame.event = value;
        hasField = true;
        break;
      case 'data':
        frame.data = frame.data === undefined ? value : `${frame.data}\n${value}`;
        hasField = true;
        break;
      case 'retry':
        frame.retryMs = Number(value);
        hasField = true;
        break;
      default:
        break;
    }
  }
  return hasField ? frame : null;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
