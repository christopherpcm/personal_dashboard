/**
 * App-lock PIN (plan.md §6.9): a CLIENT-SIDE convenience gate — a hashed PIN
 * in localStorage with idle/manual locking. This is cosmetic security only
 * (real auth stays Cognito); anyone with devtools access can bypass it.
 */
import { useSyncExternalStore } from 'react';

export interface AppLockConfig {
  /** SHA-256 hex of `${salt}:${pin}`. */
  hash: string;
  salt: string;
  idleMinutes: number;
}

const STORAGE_KEY = 'flowtick.applock';

export async function hashPin(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  if (crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // insecure-context fallback (plain http on a LAN ip) — still just cosmetic
  let h = 0;
  for (const byte of data) h = (Math.imul(h, 31) + byte) | 0;
  return `weak-${h.toString(16)}`;
}

export function getLockConfig(): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppLockConfig;
    return parsed.hash && parsed.salt ? parsed : null;
  } catch {
    return null;
  }
}

export async function setPin(pin: string, idleMinutes: number): Promise<void> {
  const salt = crypto.randomUUID();
  const hash = await hashPin(pin, salt);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ hash, salt, idleMinutes }));
  notify();
}

export function clearPin(): void {
  localStorage.removeItem(STORAGE_KEY);
  lockState.locked = false;
  notify();
}

export async function verifyPin(pin: string): Promise<boolean> {
  const config = getLockConfig();
  if (!config) return true;
  return (await hashPin(pin, config.salt)) === config.hash;
}

// --- lock state (module store, so the gate and the settings page agree) ----

const lockState = { locked: getLockConfig() !== null }; // locked at app open when configured
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function lockNow(): void {
  if (getLockConfig()) {
    lockState.locked = true;
    notify();
  }
}

export function unlock(): void {
  lockState.locked = false;
  notify();
}

export function isLocked(): boolean {
  return lockState.locked;
}

export function useAppLock(): { locked: boolean; configured: boolean } {
  // composite snapshot so config changes re-render even when `locked` didn't move
  const snap = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (lockState.locked ? 2 : 0) + (getLockConfig() !== null ? 1 : 0),
  );
  return { locked: (snap & 2) !== 0, configured: (snap & 1) !== 0 };
}
