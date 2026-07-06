import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DEV_JWT_SECRET } from '@flowtick/shared';

export interface CognitoConfig {
  userPoolId: string;
  clientId: string;
  region: string | undefined;
}

export interface ApiEnv {
  databaseUrl: string;
  port: number;
  isProd: boolean;
  appUrl: string;
  cognito: CognitoConfig | null;
  devJwtSecret: string;
  webDistDir: string;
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

  return {
    databaseUrl,
    // 8787 local default (8080 is often reserved on Windows); prod sets PORT=8080 explicitly.
    port: Number(env.PORT ?? 8787),
    isProd,
    appUrl: env.APP_URL ?? 'http://localhost:5173',
    cognito,
    devJwtSecret: env.DEV_JWT_SECRET ?? DEFAULT_DEV_JWT_SECRET,
    webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : defaultWebDist,
  };
}
