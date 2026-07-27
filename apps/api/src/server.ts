import { serve, type ServerType } from '@hono/node-server';
import {
  SSE_HEARTBEAT_MS,
  SSE_RETRY_MS,
  SSE_STREAM_MAX_MS,
  type Role,
} from '@flowtick/shared';
import {
  createDb,
  createSql,
  startWsEventListener,
  type SecretPasswordProvider,
} from '@flowtick/db';
import { createApp } from './app';
import { parseMaxRole } from './middleware/auth';
import { createVerifier, type TokenVerifier } from './auth/verifier';
import { SseHub } from './sse/hub';
import { TicketStore } from './sse/tickets';
import type { AppDeps, SseTimings } from './types';
import type { ApiEnv } from './env';

export interface StartOptions {
  databaseUrl: string;
  /** 0 = ephemeral port (tests). */
  port: number;
  isProd: boolean;
  devJwtSecret: string;
  webDistDir: string;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId?: string | null;
  /** Cap on the role auto-provisioning may grant from a token claim (RT-1). */
  autoProvisionMaxRole?: Role;
  /** Override for tests; defaults to env-driven Cognito/Dev verifier. */
  verifier?: TokenVerifier;
  cognito?: ApiEnv['cognito'];
  sse?: Partial<SseTimings>;
  /**
   * When set, the runtime pool sources its DB password from this provider
   * (Secrets Manager) so RDS secret rotation is survived without a redeploy.
   */
  passwordProvider?: SecretPasswordProvider;
}

export interface RunningServer {
  port: number;
  url: string;
  deps: AppDeps;
  close: () => Promise<void>;
}

/**
 * Wire the process: connection pool, ONE dedicated LISTEN connection feeding
 * the local SSE hub + ring buffer, hono app, HTTP server. Works with N
 * instances against one Postgres (fan-out over NOTIFY).
 */
export async function startApiServer(options: StartOptions): Promise<RunningServer> {
  const sql = createSql(
    options.databaseUrl,
    {},
    options.passwordProvider ? { passwordProvider: options.passwordProvider } : {},
  );
  const db = createDb(sql);
  const hub = new SseHub();
  const tickets = new TicketStore();
  const verifier =
    options.verifier ??
    createVerifier({
      databaseUrl: options.databaseUrl,
      port: options.port,
      isProd: options.isProd,
      appUrl: '',
      cognito: options.cognito ?? null,
      devJwtSecret: options.devJwtSecret,
      webDistDir: options.webDistDir,
    });

  const unlisten = await startWsEventListener(sql, (evt) => hub.dispatch(evt));

  const deps: AppDeps = {
    sql,
    db,
    verifier,
    tickets,
    hub,
    isProd: options.isProd,
    devJwtSecret: options.devJwtSecret,
    webDistDir: options.webDistDir,
    autoProvisionWorkspaceId: options.autoProvisionWorkspaceId ?? null,
    autoProvisionMaxRole: options.autoProvisionMaxRole ?? parseMaxRole(process.env.AUTO_PROVISION_MAX_ROLE),
    cognito: options.cognito ?? null,
    sse: {
      heartbeatMs: options.sse?.heartbeatMs ?? SSE_HEARTBEAT_MS,
      maxStreamMs: options.sse?.maxStreamMs ?? SSE_STREAM_MAX_MS,
      retryMs: options.sse?.retryMs ?? SSE_RETRY_MS,
    },
  };

  const app = createApp(deps);

  const { server, port } = await new Promise<{ server: ServerType; port: number }>(
    (resolve, reject) => {
      const srv = serve({ fetch: app.fetch, port: options.port }, (info) => {
        resolve({ server: srv, port: info.port });
      });
      srv.on('error', reject);
    },
  );

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    deps,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await unlisten();
      await sql.end({ timeout: 5 });
    },
  };
}
