/**
 * Calendar-sync configuration singleton (plan.md pattern: mirror
 * notify/pushService.ts). OAuth client credentials come from env; when a
 * provider's id/secret pair is unset that provider is silently disabled —
 * the Settings section shows a "not configured on the server" hint and the
 * connect/callback routes 404, exactly like Web Push without VAPID keys.
 *
 * A `fetchImpl` seam lets tests inject a mock provider HTTP client (same
 * injection style as configurePushService({ send })).
 */
import type { CalendarProvider } from '@flowtick/shared';

/** Minimal fetch shape used by the provider adapters (assignable from global fetch). */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ProviderCreds {
  clientId: string;
  clientSecret: string;
}

interface CalendarSyncState {
  google: ProviderCreds | null;
  microsoft: ProviderCreds | null;
  /** MS tenant segment for the OAuth endpoints (default `common`). */
  msTenant: string;
  /** Public origin; OAuth redirect base = `${appUrl}/v1/calendar-sync/callback/{provider}`. */
  appUrl: string;
  fetchImpl: FetchLike;
}

const state: CalendarSyncState = {
  google: null,
  microsoft: null,
  msTenant: 'common',
  appUrl: 'http://localhost:5173',
  fetchImpl: (url, init) => fetch(url, init),
};

export interface ConfigureCalendarSyncOpts {
  google?: ProviderCreds | null;
  microsoft?: ProviderCreds | null;
  msTenant?: string;
  appUrl?: string;
  /** Test seam: replaces global fetch for all provider HTTP. */
  fetchImpl?: FetchLike;
}

/**
 * Configure from env at boot, or from tests. Providers with a missing
 * id/secret pair stay disabled.
 */
export function configureCalendarSync(opts: ConfigureCalendarSyncOpts): void {
  if ('google' in opts) state.google = normalizeCreds(opts.google);
  if ('microsoft' in opts) state.microsoft = normalizeCreds(opts.microsoft);
  if (opts.msTenant) state.msTenant = opts.msTenant;
  if (opts.appUrl) state.appUrl = opts.appUrl;
  if (opts.fetchImpl) state.fetchImpl = opts.fetchImpl;
}

function normalizeCreds(creds: ProviderCreds | null | undefined): ProviderCreds | null {
  if (!creds || !creds.clientId || !creds.clientSecret) return null;
  return { clientId: creds.clientId, clientSecret: creds.clientSecret };
}

/** Reset to "all disabled" + real fetch (test isolation). */
export function resetCalendarSync(): void {
  state.google = null;
  state.microsoft = null;
  state.msTenant = 'common';
  state.appUrl = 'http://localhost:5173';
  state.fetchImpl = (url, init) => fetch(url, init);
}

export function isProviderConfigured(provider: CalendarProvider): boolean {
  return getProviderCreds(provider) !== null;
}

export function getProviderCreds(provider: CalendarProvider): ProviderCreds | null {
  return provider === 'google' ? state.google : state.microsoft;
}

export function getMsTenant(): string {
  return state.msTenant;
}

export function getAppUrl(): string {
  return state.appUrl;
}

export function getCalendarSyncFetch(): FetchLike {
  return state.fetchImpl;
}

/** Redirect URI registered in the provider console for a given provider. */
export function redirectUriFor(provider: CalendarProvider): string {
  return `${getAppUrl()}/v1/calendar-sync/callback/${provider}`;
}

/** Config status surfaced by GET /v1/calendar-sync/status. */
export function providerConfigStatus(): { google: boolean; microsoft: boolean } {
  return {
    google: isProviderConfigured('google'),
    microsoft: isProviderConfigured('microsoft'),
  };
}

export function anyProviderConfigured(): boolean {
  return state.google !== null || state.microsoft !== null;
}
