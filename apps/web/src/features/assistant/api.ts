/**
 * Typed API layer for the read-only chat assistant (design doc
 * 2026-08-12-chat-assistant-design.md). `getAssistantStatus` reuses the
 * shared JSON `apiFetch` client; `streamAssistantChat` talks to the
 * streaming chat endpoint directly, since its response body is a bespoke
 * SSE-shaped stream, not a single JSON payload — there is no existing
 * incremental-fetch-consumption helper in the repo to reuse (the domain
 * event hub's `connectEvents`/`EventSource` wrapper is pub/sub, not
 * request/response).
 */
import { apiFetch, getAuthHeaders } from '../../lib/api/client';
import type { ChatMessage } from './types';

export function getAssistantStatus() {
  return apiFetch<{ configured: boolean }>('/v1/assistant/status');
}

export interface StreamAssistantChatOpts {
  /** The project the caller currently has open, if any. */
  projectId?: string | null;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}

/** Streams a chat reply, calling `onDelta` per text chunk. Resolves at [DONE]. */
export async function streamAssistantChat(
  messages: ChatMessage[],
  opts: StreamAssistantChatOpts,
): Promise<void> {
  const res = await fetch('/v1/assistant/chat', {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({
      messages,
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: { message?: string } };
      message = payload.error?.message ?? message;
    } catch {
      /* non-JSON error body — keep the HTTP status message */
    }
    throw new Error(message);
  }
  if (!res.body) throw new Error('Assistant response had no body');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const line = frame.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      const data = line.slice('data: '.length);
      if (data === '[DONE]') return;

      let parsed: { delta?: string; error?: string };
      try {
        parsed = JSON.parse(data) as { delta?: string; error?: string };
      } catch {
        continue; // malformed frame — ignore rather than break the stream
      }
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.delta) opts.onDelta(parsed.delta);
    }
  }
}
