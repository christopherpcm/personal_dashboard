/**
 * OAuth callback for calendar sync — UNAUTHENTICATED, mounted before the
 * Bearer-token middleware (like the SSE stream route). The provider redirects
 * the browser here as a top-level navigation with no Authorization header, so
 * the single-use `state` minted by the connect endpoint is what authenticates
 * the request and carries {userId, workspaceId, provider} (see oauthState.ts).
 *
 *   GET /v1/calendar-sync/callback/:provider?code=&state=
 *
 * On success: exchange the code, fetch the account email, find-or-create the
 * FlowTick calendar, insert the calendar_accounts row, and 302 to
 * /settings?calendar=connected. Bad/expired state is rejected (400).
 */
import { Hono } from 'hono';
import { emptyCachedBusy, isCalendarProvider } from '@flowtick/shared';
import { calendarAccountsRepo } from '@flowtick/db';
import { ApiError } from '../../errors';
import { getAppUrl, isProviderConfigured, redirectUriFor } from '../../calendarSync/config';
import { oauthStateStore } from '../../calendarSync/oauthState';
import { establishConnection } from '../../calendarSync/syncEngine';
import type { AppDeps, AppEnv } from '../../types';

export function calendarSyncCallbackRoute(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/calendar-sync/callback/:provider', async (c) => {
    const providerParam = c.req.param('provider');
    if (!isCalendarProvider(providerParam)) {
      throw new ApiError(404, 'not_found', 'Unknown calendar provider');
    }
    const provider = providerParam;

    // State first: it both proves CSRF-safety and carries the identity, so an
    // invalid/expired/mismatched state is rejected before anything else.
    const stateParam = c.req.query('state');
    if (!stateParam) throw new ApiError(400, 'invalid_request', 'Missing state parameter');
    const state = oauthStateStore.consume(stateParam);
    if (!state || state.provider !== provider) {
      throw new ApiError(400, 'invalid_request', 'Invalid or expired OAuth state');
    }

    // Provider-side denial (user cancelled consent, etc.) -> back to settings.
    if (c.req.query('error')) {
      return c.redirect(`${getAppUrl()}/settings?calendar=error`, 302);
    }
    const code = c.req.query('code');
    if (!code) throw new ApiError(400, 'invalid_request', 'Missing authorization code');

    if (!isProviderConfigured(provider)) {
      throw new ApiError(404, 'not_found', `${provider} calendar sync is not configured`);
    }

    try {
      const conn = await establishConnection(provider, code, redirectUriFor(provider));
      const repo = calendarAccountsRepo(deps.db, state.workspaceId, state.userId);
      // Only one account per provider per user — reconnecting replaces, not duplicates.
      await repo.deleteByProvider(provider);
      await repo.create({
        provider,
        accountEmail: conn.accountEmail,
        accessToken: conn.accessToken,
        refreshToken: conn.refreshToken,
        tokenExpiresAt: conn.tokenExpiresAt,
        targetCalendarId: conn.targetCalendarId,
        cachedBusy: emptyCachedBusy(),
      });
      return c.redirect(`${getAppUrl()}/settings?calendar=connected`, 302);
    } catch (err) {
      console.error('[calendar-sync] callback exchange failed:', err);
      return c.redirect(`${getAppUrl()}/settings?calendar=error`, 302);
    }
  });

  return app;
}
