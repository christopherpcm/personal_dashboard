/**
 * Read-only chat assistant (design doc 2026-08-12-chat-assistant-design.md):
 *   GET  /v1/assistant/status — { configured } for the "not configured" hint.
 *   POST /v1/assistant/chat   — streams a Claude reply as a bespoke SSE body.
 *
 * Dormant until ANTHROPIC_API_KEY is set (see assistant/config.ts), exactly
 * like calendar sync / Web Push. Never calls a create/update/delete repo
 * function and never gives the model a tool — the only inputs are the
 * system prompt, the buildAssistantContext() text block, and the user's own
 * messages. Mounted inside the normal authenticated `v1` router in app.ts —
 * NOT the ticket-authenticated /v1/events stream.
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { assistantChatInput } from '@flowtick/shared';
import { ApiError, parseBody } from '../errors';
import { buildAssistantContext } from '../assistant/context';
import { getAssistantChatClient, isAssistantConfigured } from '../assistant/config';
import type { AppDeps, AppEnv } from '../types';

const SYSTEM_PREAMBLE =
  'You are FlowTick\'s read-only assistant. Answer questions about the ' +
  'signed-in user\'s tasks and projects using ONLY the data in the CONTEXT ' +
  'section below — never invent tasks, projects, dates, or people. You ' +
  'cannot create, edit, assign, or delete anything; if asked to make a ' +
  'change, say you can only answer questions and suggest they make the ' +
  'change themselves in FlowTick. If the answer is not in the context, say ' +
  'so rather than guessing.';

export function assistantRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/assistant/status', (c) => c.json({ configured: isAssistantConfigured() }));

  app.post('/assistant/chat', async (c) => {
    if (!isAssistantConfigured()) {
      throw new ApiError(404, 'not_found', 'Chat assistant is not configured');
    }
    const input = await parseBody(c, assistantChatInput);

    const context = await buildAssistantContext(
      deps.db,
      { workspaceId: c.get('workspaceId'), userId: c.get('user').id, role: c.get('role') },
      { projectId: input.projectId ?? null, tz: c.req.query('tz') ?? 'UTC' },
    );
    const system = `${SYSTEM_PREAMBLE}\n\nCONTEXT:\n${context}`;
    const client = getAssistantChatClient();

    return streamSSE(c, async (stream) => {
      try {
        const events = client.messages.stream({
          model: 'claude-opus-5',
          max_tokens: 1024,
          system,
          messages: input.messages,
        });
        for await (const event of events) {
          if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
            await stream.writeSSE({ data: JSON.stringify({ delta: event.delta.text ?? '' }) });
          }
        }
        await stream.writeSSE({ data: '[DONE]' });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Assistant request failed';
        await stream.writeSSE({ data: JSON.stringify({ error: message }) });
      }
    });
  });

  return app;
}
