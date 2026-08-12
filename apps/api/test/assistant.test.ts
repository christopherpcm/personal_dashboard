/**
 * Read-only chat assistant (design doc 2026-08-12-chat-assistant-design.md):
 * - status reflects ANTHROPIC_API_KEY configuration (mirrors calendarSync.test.ts)
 * - chat 404s while unconfigured
 * - Zod rejects a malformed body
 * - the context builder's project-membership gate is actually enforced: a
 *   caller who is NOT a project member never sees that project's data, even
 *   when they pass its id as `projectId` — this is the one test that would
 *   catch a missing loadProject-equivalent check in buildAssistantContext.
 *
 * No real Anthropic API calls: the client factory is replaced with a fake
 * that captures the assembled system prompt for inspection.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSql } from '@flowtick/db';
import type { Sql } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import {
  configureAssistant,
  resetAssistantConfig,
  type AssistantChatClient,
} from '../src/assistant/config';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import { addMemberViaApi, createProjectTaskViaApi, createProjectViaApi, setupProjectFixture } from './projectHelpers';

const dbUrl = inject('dbUrl');

interface Capture {
  lastSystem?: string;
}

function fakeClientFactory(capture: Capture) {
  return (): AssistantChatClient => ({
    messages: {
      stream(params) {
        capture.lastSystem = params.system;
        return (async function* () {
          yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello ' } };
          yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'world' } };
        })();
      },
    },
  });
}

describe.skipIf(!dbUrl)('read-only chat assistant (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;

  beforeAll(async () => {
    resetAssistantConfig(); // start disabled — the gating assertions run first
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl, { max: 2 });
  });

  afterAll(async () => {
    resetAssistantConfig();
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('CONFIG GATING: status reports disabled and chat 404s when unconfigured', async () => {
    const token = await devLogin(base, 'assistant-gate@flowtick.dev', 'Gate User');
    const ws = await createWorkspaceViaApi(base, token, 'assistant gate ws');

    const status = await api(base, token, 'GET', '/v1/assistant/status', { workspaceId: ws });
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ configured: false });

    const chat = await api(base, token, 'POST', '/v1/assistant/chat', {
      workspaceId: ws,
      body: { messages: [{ role: 'user', content: 'What is due today?' }] },
    });
    expect(chat.status).toBe(404);
    expect(chat.body.error.code).toBe('not_found');
  });

  it('enabling the assistant (fake client) flips status and streams a reply', async () => {
    const capture: Capture = {};
    configureAssistant({ apiKey: 'test-key', clientFactory: fakeClientFactory(capture) });

    const token = await devLogin(base, 'assistant-enabled@flowtick.dev', 'Enabled User');
    const ws = await createWorkspaceViaApi(base, token, 'assistant enabled ws');

    const status = await api(base, token, 'GET', '/v1/assistant/status', { workspaceId: ws });
    expect(status.body).toEqual({ configured: true });

    const chat = await api(base, token, 'POST', '/v1/assistant/chat', {
      workspaceId: ws,
      body: { messages: [{ role: 'user', content: 'What is due today?' }] },
    });
    expect(chat.status).toBe(200);
    // Raw SSE body (not JSON-parseable as a whole) — assert the streamed shape.
    expect(String(chat.body)).toContain('data: {"delta":"Hello ');
    expect(String(chat.body)).toContain('data: {"delta":"world"}');
    expect(String(chat.body)).toContain('data: [DONE]');
    // The system prompt always carries the caller's own "MY WORK" section.
    expect(capture.lastSystem).toContain('MY WORK');
  });

  it('Zod rejects a malformed chat body', async () => {
    configureAssistant({ apiKey: 'test-key', clientFactory: fakeClientFactory({}) });
    const token = await devLogin(base, 'assistant-zod@flowtick.dev', 'Zod User');
    const ws = await createWorkspaceViaApi(base, token, 'assistant zod ws');

    const empty = await api(base, token, 'POST', '/v1/assistant/chat', {
      workspaceId: ws,
      body: { messages: [] },
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('invalid_request');

    const badRole = await api(base, token, 'POST', '/v1/assistant/chat', {
      workspaceId: ws,
      body: { messages: [{ role: 'system', content: 'hi' }] },
    });
    expect(badRole.status).toBe(400);
  });

  it('MEMBERSHIP GATE: an outsider never sees a project they are not a member of', async () => {
    const capture: Capture = {};
    configureAssistant({ apiKey: 'test-key', clientFactory: fakeClientFactory(capture) });

    const fx = await setupProjectFixture(base, 'asst');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Secret Project',
      key: 'SEC',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);
    await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'SECRET-TASK-TITLE-CANARY',
    });

    // A project member sees the project's data in the context sent to Claude.
    const memberChat = await api(base, fx.member.token, 'POST', '/v1/assistant/chat', {
      workspaceId: fx.ws,
      body: {
        messages: [{ role: 'user', content: 'What is in this project?' }],
        projectId: project.id,
      },
    });
    expect(memberChat.status).toBe(200);
    expect(capture.lastSystem).toContain('SECRET-TASK-TITLE-CANARY');
    expect(capture.lastSystem).toContain('Secret Project');

    // An outsider (workspace member, never added to the project) passing the
    // SAME projectId must get NOTHING about that project — no task title, no
    // project name — even though the request itself succeeds.
    const outsiderChat = await api(base, fx.outsider.token, 'POST', '/v1/assistant/chat', {
      workspaceId: fx.ws,
      body: {
        messages: [{ role: 'user', content: 'What is in this project?' }],
        projectId: project.id,
      },
    });
    expect(outsiderChat.status).toBe(200);
    expect(capture.lastSystem).not.toContain('SECRET-TASK-TITLE-CANARY');
    expect(capture.lastSystem).not.toContain('Secret Project');
  });
});
