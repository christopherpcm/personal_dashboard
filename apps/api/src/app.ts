import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { envelope, onError } from './errors';
import { authMiddleware } from './middleware/auth';
import { workspaceGate } from './middleware/workspace';
import { assistantRoutes } from './routes/assistant';
import { bootstrapRoutes } from './routes/bootstrap';
import { calendarSyncCallbackRoute } from './routes/calendarSync/callback';
import { calendarSyncRoutes } from './routes/calendarSync';
import { dataFeatureRoutes } from './routes/dataFeatures';
import { devLoginRoutes } from './routes/devLogin';
import { eventStreamRoute, eventTicketRoutes } from './routes/events';
import { listRoutes } from './routes/lists';
import { notifyRoutes } from './routes/notify';
import { unsubscribeRoute } from './routes/notify/unsubscribe';
import { phase5Routes } from './routes/phase5';
import { projectRoutes } from './routes/projects';
import { scheduleRoutes } from './routes/schedule';
import { statsRoutes } from './routes/stats';
import { taskDomainRoutes } from './routes/taskDomain';
import { workspaceAdminRoutes } from './routes/workspaceAdmin';
import { inlineScriptHashes, mountStaticFrontend } from './static';
import type { AppDeps } from './types';

/**
 * Security response headers (audit finding M-3). The app previously sent NONE:
 * no CSP, no frame-ancestors, no nosniff, no HSTS — while holding the Cognito
 * ID token in localStorage, where any script in the origin can read it. Headers
 * are the control that bounds the blast radius of a future XSS or a
 * compromised frontend dependency, so they are applied to EVERY response,
 * ahead of the API routes and the static mount alike.
 *
 * connect-src MUST include the Cognito endpoints or sign-in breaks: the SPA's
 * oidc-client-ts fetches the discovery document and POSTs the PKCE code to the
 * token endpoint, and both are cross-origin XHR. Those origins are DERIVED from
 * the Cognito config the API already holds — deriving beats documenting,
 * because a CSP that has to be kept in sync by hand is a CSP that will
 * eventually lock users out. CSP_CONNECT_SRC remains for anything extra
 * (a custom hosted-UI domain, an analytics endpoint).
 */
export function cognitoConnectSrc(cognito: { region?: string | undefined } | null): string[] {
  if (!cognito) return [];
  const region = cognito.region;
  if (!region) return [];
  return [
    // JWKS + OIDC discovery + token endpoint for a user-pool authority
    `https://cognito-idp.${region}.amazonaws.com`,
    // Hosted-UI / custom-domain authority (…auth.<region>.amazoncognito.com)
    `https://*.auth.${region}.amazoncognito.com`,
  ];
}

function securityHeaders(opts: { scriptHashes: string[]; extraConnectSrc: string[] }) {
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // No 'unsafe-inline'/'unsafe-eval': the one inline script (pre-paint
      // theme) is allowed by its exact hash, computed from the built file.
      scriptSrc: ["'self'", ...opts.scriptHashes],
      // Inline STYLE is a different risk class from inline script, and the
      // charting/calendar libraries set style attributes at runtime.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'], // remote avatarUrl
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", ...opts.extraConnectSrc],
      workerSrc: ["'self'"], // /sw.js — web push
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"], // clickjacking
      frameSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
    strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    xContentTypeOptions: 'nosniff',
    xFrameOptions: 'DENY',
    referrerPolicy: 'strict-origin-when-cross-origin',
    crossOriginOpenerPolicy: 'same-origin',
    crossOriginResourcePolicy: 'same-origin',
    // Not set: crossOriginEmbedderPolicy (would break remote avatar images).
    removePoweredBy: true,
  });
}

/**
 * Assemble the hono app. Route classes (plan.md §5/§11):
 *  1. /healthz — public, DB ping.
 *  2. /v1/dev/login — dev only (never registered in production -> 404).
 *  3. /v1/events — ticket auth (EventSource cannot send headers).
 *  4. bootstrap routes — JWT only: /v1/me, /v1/workspaces (GET/POST).
 *  5. everything else — JWT + X-Workspace-Id membership gate (403 without).
 *  6. static frontend + SPA fallback, only if the web build exists.
 */
export function createApp(deps: AppDeps): Hono<import('./types').AppEnv> {
  const app = new Hono<import('./types').AppEnv>();

  app.onError(onError);
  app.notFound((c) => c.json(envelope('not_found', 'Route not found'), 404));

  // 0. security headers — first, so they land on every response including
  // errors, the SPA shell, and the static assets.
  app.use(
    '*',
    securityHeaders({
      scriptHashes: inlineScriptHashes(deps.webDistDir),
      extraConnectSrc: [
        ...cognitoConnectSrc(deps.cognito ?? null),
        ...(process.env.CSP_CONNECT_SRC ?? '').split(/\s+/).filter(Boolean),
      ],
    }),
  );

  // 1. health (DB ping)
  app.get('/healthz', async (c) => {
    try {
      await deps.sql`select 1`;
      return c.json({ ok: true });
    } catch {
      return c.json(envelope('internal', 'database unreachable'), 503);
    }
  });

  // 2. dev login — registered ONLY outside production; explicit 404 in prod
  if (!deps.isProd) {
    app.route('/v1', devLoginRoutes(deps));
  } else {
    app.post('/v1/dev/login', (c) =>
      c.json(envelope('not_found', 'Not available in production'), 404),
    );
  }

  // 3. SSE stream (single-use ticket auth)
  app.route('/v1', eventStreamRoute(deps));

  // 3b. Calendar-sync OAuth callback — state-authenticated (no Bearer token),
  // so it must sit OUTSIDE the auth middleware like the SSE stream.
  app.route('/v1', calendarSyncCallbackRoute(deps));

  // 3c. Email unsubscribe — token-authenticated (email footer link, no Bearer
  // token), so it also sits OUTSIDE the auth middleware.
  app.route('/v1', unsubscribeRoute(deps));

  // 4 + 5. authenticated API
  const v1 = new Hono<import('./types').AppEnv>();
  v1.use('*', authMiddleware(deps));
  // bootstrap-exempt routes terminate before the gate runs
  v1.route('/', bootstrapRoutes(deps));
  // the isolation gate for everything registered after it
  v1.use('*', workspaceGate(deps));
  v1.route('/', workspaceAdminRoutes(deps));
  v1.route('/', assistantRoutes(deps));
  v1.route('/', listRoutes(deps));
  v1.route('/', phase5Routes(deps));
  v1.route('/', taskDomainRoutes(deps));
  v1.route('/', dataFeatureRoutes(deps));
  v1.route('/', scheduleRoutes(deps));
  v1.route('/', projectRoutes(deps));
  v1.route('/', statsRoutes(deps));
  v1.route('/', notifyRoutes(deps));
  v1.route('/', calendarSyncRoutes(deps));
  v1.route('/', eventTicketRoutes(deps));
  app.route('/v1', v1);

  // 6. static frontend (guarded — apps/web may not exist in this worktree)
  mountStaticFrontend(app, deps.webDistDir);

  return app;
}
