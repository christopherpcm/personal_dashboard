import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CognitoConfig {
  userPoolId: string;
  clientId: string;
  region: string | undefined;
}

/** OAuth client credentials for one calendar provider (null = not configured). */
export interface CalendarProviderCredsEnv {
  clientId: string;
  clientSecret: string;
}

/**
 * Calendar-sync config (Wave 3). Each provider is enabled only when BOTH its
 * id and secret are set — otherwise it stays dormant (like Cognito/VAPID).
 */
export interface CalendarSyncEnv {
  google: CalendarProviderCredsEnv | null;
  microsoft: CalendarProviderCredsEnv | null;
  msTenant: string;
  /** Redirect base: `${appUrl}/v1/calendar-sync/callback/{provider}`. */
  appUrl: string;
}

/**
 * Amazon SES email config (email notifications). Dormant unless BOTH
 * `SES_REGION` and `EMAIL_FROM` are set — exactly like Cognito/VAPID. When
 * unset, `sendEmail*` is a silent no-op.
 */
export interface SesEnv {
  region: string;
  fromAddress: string;
  replyTo?: string;
  /** Cross-account role to assume for sending (SES lives in another account). */
  roleArn?: string;
}

export interface ApiEnv {
  databaseUrl: string;
  /**
   * Secrets Manager ARN holding the rotating DB password (JSON `{password}`).
   * When set, the runtime pool + boot migration source the password from here
   * so RDS-managed secret rotation no longer requires a redeploy.
   */
  dbSecretArn?: string;
  /**
   * Region for `dbSecretArn` lookups (default 'us-east-1'). Optional on the
   * type so partial ApiEnv literals (e.g. the verifier config) still type;
   * `loadEnv` always populates it.
   */
  dbSecretRegion?: string;
  port: number;
  isProd: boolean;
  appUrl: string;
  cognito: CognitoConfig | null;
  devJwtSecret: string;
  webDistDir: string;
  /** Optional so partial ApiEnv literals (e.g. the verifier config) still type. */
  calendarSync?: CalendarSyncEnv;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId?: string | null;
  /** SES email config — only present when SES_REGION && EMAIL_FROM are set. */
  ses?: SesEnv;
  /** HMAC secret for unsubscribe/manage-notification links (email footers). */
  unsubscribeSecret?: string;
  /**
   * base64 32-byte AES-256-GCM key encrypting calendar OAuth tokens at rest
   * (audit M-5). Unset => tokens stored as-is (a warning is logged). Generate
   * with `openssl rand -base64 32`. Losing a key in use makes existing tokens
   * unreadable — users would have to reconnect their calendars.
   */
  tokenEncryptionKey?: string;
  /**
   * Anthropic API key powering the read-only chat assistant. Dormant (like
   * VAPID/calendar-sync) until set — the chat panel shows a not-configured
   * hint and `POST /v1/assistant/chat` 404s.
   */
  anthropicApiKey?: string;
}

/**
 * Ephemeral HS256 secret for the dev verifier when DEV_JWT_SECRET is unset
 * (audit L-3). Set DEV_JWT_SECRET explicitly if you need tokens to survive a
 * restart or to be shared across processes.
 */
function randomDevSecret(): string {
  return randomBytes(32).toString('hex');
}

/** Both id+secret must be present for a provider to be considered configured. */
function calendarCreds(
  id: string | undefined,
  secret: string | undefined,
): CalendarProviderCredsEnv | null {
  return id && secret ? { clientId: id, clientSecret: secret } : null;
}

/**
 * Load + validate runtime configuration (plan.md §13 env vars).
 * Hard rule: production boot without Cognito config must fail loudly.
 */
export function loadEnv(env: NodeJS.ProcessEnv = process.env): ApiEnv {
  const isProd = env.NODE_ENV === 'production';

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required (see .env.example)');
  }

  const cognito: CognitoConfig | null = env.COGNITO_USER_POOL_ID
    ? {
        userPoolId: env.COGNITO_USER_POOL_ID,
        clientId: env.COGNITO_CLIENT_ID ?? '',
        region: env.COGNITO_REGION,
      }
    : null;

  if (isProd && !cognito) {
    throw new Error(
      'FATAL: NODE_ENV=production but COGNITO_USER_POOL_ID is not set. ' +
        'The dev token verifier is never used in production — configure ' +
        'COGNITO_USER_POOL_ID / COGNITO_CLIENT_ID / COGNITO_REGION.',
    );
  }
  if (cognito && !cognito.clientId) {
    throw new Error('COGNITO_CLIENT_ID is required when COGNITO_USER_POOL_ID is set.');
  }

  // Default: ../web/dist relative to apps/api (only served if it exists).
  const defaultWebDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

  const appUrl = env.APP_URL ?? 'http://localhost:5173';

  // SES stays dormant unless BOTH region + from-address are set (like Cognito).
  const ses: SesEnv | undefined =
    env.SES_REGION && env.EMAIL_FROM
      ? {
          region: env.SES_REGION,
          fromAddress: env.EMAIL_FROM,
          ...(env.EMAIL_REPLY_TO ? { replyTo: env.EMAIL_REPLY_TO } : {}),
          ...(env.SES_ROLE_ARN ? { roleArn: env.SES_ROLE_ARN } : {}),
        }
      : undefined;

  return {
    databaseUrl,
    ...(env.DB_SECRET_ARN ? { dbSecretArn: env.DB_SECRET_ARN } : {}),
    dbSecretRegion: env.DB_SECRET_REGION ?? 'us-east-1',
    // 8787 local default (8080 is often reserved on Windows); prod sets PORT=8080 explicitly.
    port: Number(env.PORT ?? 8787),
    isProd,
    appUrl,
    cognito,
    // Audit L-3: fall back to a RANDOM per-process secret rather than the
    // compiled-in constant. Production already hard-fails without Cognito and
    // never registers /v1/dev/login, so this is defence in depth — but a dev
    // instance reachable on a LAN was previously forgeable by anyone who had
    // read the repo. Ephemeral means dev tokens don't survive a restart, which
    // is the right trade for a dev-only credential.
    devJwtSecret: env.DEV_JWT_SECRET ?? randomDevSecret(),
    webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : defaultWebDist,
    autoProvisionWorkspaceId: env.AUTO_PROVISION_WORKSPACE_ID ?? null,
    ...(ses ? { ses } : {}),
    ...(env.UNSUBSCRIBE_SECRET ? { unsubscribeSecret: env.UNSUBSCRIBE_SECRET } : {}),
    ...(env.TOKEN_ENCRYPTION_KEY ? { tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY } : {}),
    ...(env.ANTHROPIC_API_KEY ? { anthropicApiKey: env.ANTHROPIC_API_KEY } : {}),
    calendarSync: {
      google: calendarCreds(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
      microsoft: calendarCreds(env.MS_CLIENT_ID, env.MS_CLIENT_SECRET),
      msTenant: env.MS_TENANT ?? 'common',
      appUrl,
    },
  };
}
