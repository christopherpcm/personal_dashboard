/**
 * Workspace invite email (plan.md Task 8): creating a NEW invite sends a
 * transactional (email-only) invite email to the invited address; hitting the
 * route again for an ALREADY-open invite must NOT send a second email.
 */
import { afterAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { configureEmailService, resetEmailService } from '../src/notify/emailService';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('POST /v1/workspaces/:id/invites email (integration)', () => {
  const servers: RunningServer[] = [];

  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  async function boot() {
    const server = await startTestServer(dbUrl);
    servers.push(server);
    return server.url;
  }

  it('EMAIL: a NEW invite emails the invitee; an already-open invite does not re-send', async () => {
    const base = await boot();
    const adminToken = await devLogin(base, 'inv-admin@flowtick.dev', 'Inviter Admin');
    const wsId = await createWorkspaceViaApi(base, adminToken, 'Invite WS');

    const sent: Array<{ to: string; subject: string }> = [];
    configureEmailService({
      region: 'x',
      fromAddress: 'noreply@x',
      send: async (msg) => {
        sent.push({ to: msg.to, subject: msg.subject });
        return { ok: true };
      },
    });
    try {
      const invitee = 'inv-newcomer@flowtick.dev';

      // New invite -> a single email to the invited address.
      const first = await api(base, adminToken, 'POST', `/v1/workspaces/${wsId}/invites`, {
        workspaceId: wsId,
        body: { email: invitee, role: 'member' },
      });
      expect(first.status).toBe(201);
      expect(sent.filter((m) => m.to === invitee)).toHaveLength(1);

      // Already-open invite (the `!created` branch) -> no second email.
      const before = sent.length;
      const second = await api(base, adminToken, 'POST', `/v1/workspaces/${wsId}/invites`, {
        workspaceId: wsId,
        body: { email: invitee, role: 'member' },
      });
      expect(second.status).toBe(200);
      expect(sent.length).toBe(before);
    } finally {
      resetEmailService();
    }
  });
});
