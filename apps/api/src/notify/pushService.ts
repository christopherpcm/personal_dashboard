/**
 * Web Push sender (plan.md §6.5): VAPID keys from env
 * (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY). When unset, push is silently
 * disabled — subscriptions are still stored, everything else works.
 *
 * Dead subscriptions (endpoint gone: HTTP 404/410) are pruned on send.
 * Tests inject a mock sender via `configurePushService({ send })` and
 * generate throwaway VAPID keys with `webpush.generateVAPIDKeys()`.
 */
import webpush from 'web-push';
import { pushRepo, type Db, type PushSubscriptionRow } from '@flowtick/db';

export interface PushPayload {
  title: string;
  body: string;
  /** SPA path to open on notification click (deep link). */
  url: string;
  tag?: string;
}

export type PushSendFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<unknown>;

interface PushServiceState {
  publicKey: string | null;
  send: PushSendFn | null;
}

const state: PushServiceState = { publicKey: null, send: null };

function isWebPushError(err: unknown): err is { statusCode: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'statusCode' in err &&
    typeof (err as { statusCode: unknown }).statusCode === 'number'
  );
}

/**
 * Configure from env (call once at boot) or from tests (mock `send`).
 * Missing keys -> disabled (getVapidPublicKey() = null, sends are no-ops).
 */
export function configurePushService(opts: {
  vapidPublicKey?: string | undefined;
  vapidPrivateKey?: string | undefined;
  vapidSubject?: string | undefined;
  /** Test seam: replaces the real webpush.sendNotification. */
  send?: PushSendFn;
}): void {
  if (opts.send) {
    state.publicKey = opts.vapidPublicKey ?? null;
    state.send = opts.send;
    return;
  }
  if (!opts.vapidPublicKey || !opts.vapidPrivateKey) {
    state.publicKey = null;
    state.send = null;
    return;
  }
  const subject = opts.vapidSubject ?? 'mailto:admin@flowtick.local';
  webpush.setVapidDetails(subject, opts.vapidPublicKey, opts.vapidPrivateKey);
  state.publicKey = opts.vapidPublicKey;
  state.send = (subscription, payload) => webpush.sendNotification(subscription, payload);
}

/** Reset to "disabled" (test isolation). */
export function resetPushService(): void {
  state.publicKey = null;
  state.send = null;
}

export function isPushEnabled(): boolean {
  return state.send !== null;
}

export function getVapidPublicKey(): string | null {
  return state.publicKey;
}

/**
 * Send `payload` to every subscription of `userId`. Never throws:
 * 404/410 -> subscription pruned; other errors -> logged and skipped.
 * Returns the number of successful sends.
 */
export async function sendPushToUser(
  db: Db,
  userId: string,
  payload: PushPayload,
): Promise<number> {
  if (!state.send) return 0;
  const repo = pushRepo(db);
  const subs: PushSubscriptionRow[] = await repo.forUser(userId);
  if (subs.length === 0) return 0;

  const body = JSON.stringify(payload);
  let sent = 0;
  for (const sub of subs) {
    const keys = sub.keys as { p256dh: string; auth: string };
    try {
      await state.send({ endpoint: sub.endpoint, keys }, body);
      sent += 1;
    } catch (err) {
      if (isWebPushError(err) && (err.statusCode === 404 || err.statusCode === 410)) {
        await repo.prune(sub.endpoint); // dead endpoint — remove it
      } else {
        console.error('[push] send failed:', err);
      }
    }
  }
  return sent;
}
