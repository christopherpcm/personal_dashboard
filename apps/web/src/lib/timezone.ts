/**
 * The user's effective timezone.
 *
 * Every date question in FlowTick ("is this due today?", "which week is this?")
 * is relative to a person, not to the server. Users can be in Kolkata, Santiago,
 * Tokyo, Bogotá — anywhere — so the zone has to be an explicit, per-user,
 * cross-device value rather than whatever the current browser happens to report.
 *
 * Resolution order:
 *   1. the zone saved on the user's account (users.timezone) — follows them to
 *      every device and browser, and is what server-side jobs (the daily digest)
 *      use, so the app and the emails agree
 *   2. the browser's detected zone — used on first ever login, then persisted
 *   3. UTC — last resort if Intl reports nothing
 *
 * Kept as a module-level value (not React state) because the API client's
 * `tz=` query parameter is built outside the component tree.
 */

let savedTz: string | null = null;

/** What the browser thinks we are in. */
export function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Install the account's saved zone (from /v1/me) — call once at bootstrap. */
export function setSavedTimezone(tz: string | null): void {
  savedTz = tz && isSupportedTimezone(tz) ? tz : null;
}

/** The zone all date-scoped requests and renders should use. */
export function effectiveTimezone(): string {
  return savedTz ?? detectBrowserTimezone();
}

/** True when this browser's Intl can actually resolve the zone. */
export function isSupportedTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Every IANA zone this browser knows, for the Settings picker. Falls back to a
 * small representative list on engines without `supportedValuesOf` so the
 * control is never empty.
 */
export function allTimezones(): string[] {
  const supported = (
    Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
  ).supportedValuesOf;
  if (typeof supported === 'function') {
    try {
      return supported.call(Intl, 'timeZone');
    } catch {
      /* fall through */
    }
  }
  return [
    'UTC',
    'America/Los_Angeles',
    'America/Denver',
    'America/Chicago',
    'America/New_York',
    'America/Bogota',
    'America/Santiago',
    'America/Sao_Paulo',
    'Europe/London',
    'Europe/Berlin',
    'Africa/Cairo',
    'Asia/Dubai',
    'Asia/Kolkata',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Australia/Sydney',
    'Pacific/Auckland',
  ];
}

/** "Asia/Kolkata (GMT+5:30)" — what the picker shows. */
export function timezoneLabel(tz: string, at: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(at);
    const offset = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    return offset ? `${tz.replace(/_/g, ' ')} (${offset})` : tz.replace(/_/g, ' ');
  } catch {
    return tz;
  }
}
