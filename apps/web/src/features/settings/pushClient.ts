/**
 * Browser side of Web Push opt-in (plan.md §6.5): service worker
 * registration, permission flow, PushManager subscribe/unsubscribe, and the
 * matching /v1/push calls.
 */
import { apiFetch } from '../../lib/api/client';

export function isPushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Registered at boot from main.tsx (safe to call repeatedly). */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch((err) => {
    console.warn('[push] service worker registration failed:', err);
  });
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

export type PushStatus =
  | 'unsupported'
  | 'server-disabled'
  | 'permission-denied'
  | 'subscribed'
  | 'unsubscribed';

export async function getPushStatus(): Promise<PushStatus> {
  if (!isPushSupported()) return 'unsupported';
  const { publicKey } = await apiFetch<{ publicKey: string | null }>('/v1/push/vapid-public-key');
  if (!publicKey) return 'server-disabled';
  if (Notification.permission === 'denied') return 'permission-denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'subscribed' : 'unsubscribed';
}

/** Full opt-in flow. Throws with a readable message on failure. */
export async function enablePush(): Promise<void> {
  if (!isPushSupported()) throw new Error('This browser does not support Web Push.');
  const { publicKey } = await apiFetch<{ publicKey: string | null }>('/v1/push/vapid-public-key');
  if (!publicKey) {
    throw new Error('Push is not configured on the server (VAPID keys missing).');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey).buffer as ArrayBuffer,
  });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Browser returned an incomplete push subscription.');
  }
  await apiFetch('/v1/push/subscribe', {
    method: 'POST',
    body: {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      userAgent: navigator.userAgent,
    },
  });
}

export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  await apiFetch('/v1/push/subscribe', { method: 'DELETE', body: { endpoint } }).catch(() => {
    /* server row may already be pruned — fine */
  });
}
