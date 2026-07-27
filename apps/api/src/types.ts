import type { Role } from '@flowtick/shared';
import type { Db, ScopedDb, Sql, UserRow } from '@flowtick/db';
import type { TokenVerifier } from './auth/verifier';
import type { CognitoConfig } from './env';
import type { SseHub } from './sse/hub';
import type { TicketStore } from './sse/tickets';

/** Hono context variables set by the auth + workspace middlewares. */
export type AppEnv = {
  Variables: {
    user: UserRow;
    workspaceId: string;
    role: Role;
    scoped: ScopedDb;
  };
};

/** SSE stream tuning — tests shrink these; prod uses plan.md §11 values. */
export interface SseTimings {
  heartbeatMs: number;
  maxStreamMs: number;
  retryMs: number;
}

/** Everything the route layer needs (handlers stay thin; logic in packages). */
export interface AppDeps {
  sql: Sql;
  db: Db;
  verifier: TokenVerifier;
  tickets: TicketStore;
  hub: SseHub;
  isProd: boolean;
  devJwtSecret: string;
  webDistDir: string;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId: string | null;
  /**
   * Highest role auto-provisioning may grant from the token's `custom:role`
   * claim (red-team RT-1). Default 'member'.
   */
  autoProvisionMaxRole?: Role;
  /**
   * Cognito config, when configured. Used to DERIVE the CSP connect-src
   * allowances the OIDC sign-in flow needs — see cognitoConnectSrc in app.ts.
   */
  cognito?: CognitoConfig | null;
  sse: SseTimings;
}
