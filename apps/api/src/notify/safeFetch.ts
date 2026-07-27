/**
 * SSRF-hardened outbound fetch for user-supplied URLs (audit finding H-3,
 * docs/security-audit-2026-07-28.md).
 *
 * The iCal subscription feature lets any authenticated member hand the server
 * a URL that it then fetches — immediately on create and hourly from cron.
 * Without a guard that is a request forger sitting inside the VPC, with reach
 * to the ECS task-credential endpoint (169.254.170.2), instance metadata
 * (169.254.169.254), localhost, and every internal service the task's security
 * group allows. Results are partially readable back through cached_events and
 * last_error, so it is not even blind.
 *
 * What this module enforces:
 *   1. http/https only — no file:, gopher:, ftp:, data:.
 *   2. Every DNS answer must be a public address. ALL A/AAAA records are
 *      checked, not just the first.
 *   3. No DNS rebinding: the validated address is handed straight to the
 *      socket via the `lookup` hook, so the host we checked is the host we
 *      connect to. (This is why it uses node:http/https rather than fetch —
 *      global fetch offers no way to pin the connect address without pulling
 *      in undici as a dependency.)
 *   4. Redirects are followed manually, re-validating every hop, with a cap.
 *   5. Response bodies are truncated at a byte ceiling.
 *
 * Tests need to reach a loopback fixture server, so the private-address rule is
 * relaxable via `configureOutboundFetch({ allowPrivateHosts: true })` — the
 * same boot-time-configuration pattern as pushService/emailService/
 * unsubscribeToken. It defaults to SAFE and production never sets it.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net, { type LookupFunction } from 'node:net';

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

export const DEFAULT_MAX_REDIRECTS = 3;
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;

let allowPrivateHosts = false;

/** Boot-time config. `allowPrivateHosts` is a TEST seam — never set in prod. */
export function configureOutboundFetch(opts: { allowPrivateHosts?: boolean }): void {
  allowPrivateHosts = opts.allowPrivateHosts === true;
}

/** Restore the safe default (test isolation). */
export function resetOutboundFetch(): void {
  allowPrivateHosts = false;
}

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true; // unparseable => refuse
  const o = parts.map((p) => Number(p));
  if (o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = o as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local — IMDS / ECS creds live here
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a >= 224) return true; // multicast 224/4 + reserved 240/4 + broadcast
  return false;
}

/**
 * Expand an IPv6 literal into its 8 16-bit groups, or null if unparseable.
 * Needed because `new URL()` normalizes IPv4-mapped forms to hex —
 * `http://[::ffff:169.254.169.254]/` comes back as `[::ffff:a9fe:a9fe]` — so a
 * dotted-quad regex alone silently misses the metadata address.
 */
function expandIpv6(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0] ?? '';
  // Trailing dotted-quad form (::ffff:10.0.0.1) -> convert the tail to hex.
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted?.[1] !== undefined && dotted[2] !== undefined) {
    const o = dotted[2].split('.').map(Number);
    if (o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const [a, b, c, d] = o as [number, number, number, number];
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const g of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0] ?? '');
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const tail = parse(halves[1] ?? '');
  if (!tail) return null;
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  return [...head, ...Array<number>(fill).fill(0), ...tail];
}

function isBlockedIpv6(ip: string): boolean {
  const g = expandIpv6(ip);
  if (!g) return true; // unparseable => refuse
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) — classify by
  // the embedded v4 address, or 169.254.169.254 sails through as an IPv6 host.
  const topFourZero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  if (topFourZero && (g[5] === 0xffff || g[5] === 0)) {
    const hi = g[6] ?? 0;
    const lo = g[7] ?? 0;
    const v4 = `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
    // ::1 (loopback) and :: (unspecified) fall out of this as 0.0.0.1 / 0.0.0.0,
    // both of which isBlockedIpv4 already refuses via the 0.0.0.0/8 rule.
    return isBlockedIpv4(v4);
  }
  const first = g[0] ?? 0;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/** True when this literal address must never be dialled from the server. */
export function isBlockedIp(ip: string): boolean {
  return ip.includes(':') ? isBlockedIpv6(ip) : isBlockedIpv4(ip);
}

/** Hostnames that resolve inside a cloud/container network by convention. */
function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.cluster.local')
  );
}

/**
 * Validate a URL's shape before any network activity. Throws BlockedUrlError.
 * DNS is checked separately, at connect time, by {@link guardedLookup}.
 */
export function assertFetchableUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('Not a valid absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError(`Unsupported URL scheme "${url.protocol}" (http/https only)`);
  }
  if (!allowPrivateHosts && isBlockedHostname(url.hostname)) {
    throw new BlockedUrlError(`Refusing to fetch an internal hostname: ${url.hostname}`);
  }
  // CRITICAL: when the host is already a literal address, Node performs NO DNS
  // resolution and the `lookup` hook below is never invoked — so a bare
  // http://169.254.169.254/ would sail straight past the connect-time guard.
  // Literal addresses therefore have to be classified right here, synchronously.
  // (`url.hostname` keeps the brackets on IPv6, and normalizes IPv4-mapped
  // forms to hex, which expandIpv6 handles.)
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivateHosts && net.isIP(literal) !== 0 && isBlockedIp(literal)) {
    throw new BlockedUrlError(`Refusing to fetch a non-public address: ${literal}`);
  }
  return url;
}

/**
 * dns.lookup wrapper that rejects the whole request unless EVERY answer is a
 * public address, then returns one of those validated addresses for the socket
 * to connect to. Because the connection reuses this exact result, a DNS record
 * that flips to a private address after validation cannot be reached.
 */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...(options as object), all: true }, (err, addresses) => {
    if (err) {
      callback(err, '', 0);
      return;
    }
    const list = Array.isArray(addresses) ? addresses : [addresses];
    if (list.length === 0) {
      callback(new BlockedUrlError(`${hostname} did not resolve`), '', 0);
      return;
    }
    if (!allowPrivateHosts) {
      const blocked = list.find((a) => isBlockedIp(a.address));
      if (blocked) {
        callback(
          new BlockedUrlError(
            `Refusing to fetch ${hostname}: resolves to non-public address ${blocked.address}`,
          ),
          '',
          0,
        );
        return;
      }
    }
    const chosen = list[0];
    if (!chosen) {
      callback(new BlockedUrlError(`${hostname} did not resolve`), '', 0);
      return;
    }
    callback(null, chosen.address, chosen.family);
  });
};

// ---------------------------------------------------------------------------
// The fetch itself
// ---------------------------------------------------------------------------

export interface SafeFetchResult {
  ok: boolean;
  status: number;
  body: string;
  /** Final URL after redirects. */
  url: string;
  /** True when the body hit maxBytes and was cut short. */
  truncated: boolean;
}

export interface SafeFetchOptions {
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  accept?: string;
}

function requestOnce(
  url: URL,
  opts: Required<Pick<SafeFetchOptions, 'maxBytes' | 'timeoutMs'>> & { accept: string },
  signal?: AbortSignal,
): Promise<{ status: number; location: string | null; body: string; truncated: boolean }> {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup,
        headers: { accept: opts.accept, 'user-agent': 'FlowTick-Calendar/1.0' },
        timeout: opts.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : null;
        // Don't download a redirect's body — we only need Location.
        if (location && status >= 300 && status < 400) {
          res.destroy();
          resolve({ status, location, body: '', truncated: false });
          return;
        }
        let size = 0;
        let truncated = false;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size > opts.maxBytes) {
            truncated = true;
            chunks.push(chunk.subarray(0, chunk.length - (size - opts.maxBytes)));
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({ status, location: null, body: Buffer.concat(chunks).toString('utf8'), truncated }),
        );
        res.on('close', () => {
          if (truncated) {
            resolve({
              status,
              location: null,
              body: Buffer.concat(chunks).toString('utf8'),
              truncated,
            });
          }
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error(`Timed out after ${opts.timeoutMs}ms`)));
    req.on('error', reject);
    if (signal) {
      if (signal.aborted) req.destroy(new Error('Aborted'));
      else signal.addEventListener('abort', () => req.destroy(new Error('Aborted')), { once: true });
    }
    req.end();
  });
}

/**
 * Fetch a user-supplied URL with every SSRF control applied. Throws
 * BlockedUrlError for a refused destination and Error for transport failures;
 * callers store the message (fetchCalendarSubscription puts it in last_error).
 */
export async function safeFetch(raw: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const cfg = {
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    accept: options.accept ?? '*/*',
  };

  let url = assertFetchableUrl(raw);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await requestOnce(url, cfg, options.signal);
    if (!res.location) {
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        body: res.body,
        url: url.toString(),
        truncated: res.truncated,
      };
    }
    // Re-validate every hop: an allowed public host redirecting to
    // 169.254.169.254 is the classic bypass.
    url = assertFetchableUrl(new URL(res.location, url).toString());
  }
  throw new BlockedUrlError(`Exceeded ${maxRedirects} redirects`);
}
