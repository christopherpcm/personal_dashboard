/**
 * Single-use OAuth `state` store for the calendar-sync connect flow.
 *
 * The provider redirects the browser back to
 * `GET /v1/calendar-sync/callback/:provider` as a top-level navigation with
 * NO Authorization header, so that route cannot sit behind the Bearer-token
 * middleware. We solve authentication exactly like SSE tickets
 * (sse/tickets.ts): the authenticated connect endpoint mints an opaque,
 * single-use `state` bound to {userId, workspaceId, provider}; the callback
 * consumes it. State is CSRF protection AND the identity carrier.
 *
 * In-memory is fine (single instance); entries expire after 10 minutes and
 * are deleted on first use.
 */
import { randomBytes } from 'node:crypto';
import type { CalendarProvider } from '@flowtick/shared';

/** OAuth state TTL — generous enough for a consent screen (plan: 10 min). */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface OAuthStateData {
  userId: string;
  workspaceId: string;
  provider: CalendarProvider;
  expiresAt: number;
}

export class OAuthStateStore {
  private readonly states = new Map<string, OAuthStateData>();

  constructor(
    private readonly ttlMs: number = OAUTH_STATE_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  issue(userId: string, workspaceId: string, provider: CalendarProvider): string {
    this.sweep();
    const state = randomBytes(24).toString('base64url');
    this.states.set(state, {
      userId,
      workspaceId,
      provider,
      expiresAt: this.now() + this.ttlMs,
    });
    return state;
  }

  /** Single use: deleted whether or not still valid. */
  consume(state: string): OAuthStateData | null {
    const data = this.states.get(state);
    this.states.delete(state);
    if (!data || data.expiresAt <= this.now()) return null;
    return data;
  }

  get size(): number {
    return this.states.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, data] of this.states) {
      if (data.expiresAt <= now) this.states.delete(key);
    }
  }
}

/**
 * Process-wide store shared by the authenticated connect route and the
 * unauthenticated callback route (they are mounted separately in app.ts).
 */
export const oauthStateStore = new OAuthStateStore();
