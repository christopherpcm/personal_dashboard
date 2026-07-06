/**
 * POST /v1/dev/login — dev-only token mint (the contract the frontend codes
 * against until Cognito pool ids exist). 404 in production: the route is
 * simply never registered there.
 *
 * Body {email, displayName} -> {token} (HS256, sub = "dev-" + short hash of email).
 */
import { Hono } from 'hono';
import { sign } from 'hono/jwt';
import { devLoginInput } from '@flowtick/shared';
import { devSubForEmail } from '@flowtick/db';
import { parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';

const DEV_TOKEN_TTL_SEC = 12 * 60 * 60;

export function devLoginRoutes(deps: Pick<AppDeps, 'devJwtSecret'>): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post('/dev/login', async (c) => {
    const input = await parseBody(c, devLoginInput);
    const now = Math.floor(Date.now() / 1000);
    const token = await sign(
      {
        sub: devSubForEmail(input.email),
        email: input.email,
        ...(input.displayName ? { name: input.displayName } : {}),
        iat: now,
        exp: now + DEV_TOKEN_TTL_SEC,
      },
      deps.devJwtSecret,
      'HS256',
    );
    return c.json({ token });
  });

  return app;
}
