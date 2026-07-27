/**
 * Regression suite for the 2026-07-28 security audit (docs/security-audit-2026-07-28.md).
 *
 * Finding H-3 (high, SSRF): `icalUrl` was validated with a bare `z.url()` and
 * handed to global `fetch`, on create and hourly from cron. That is a request
 * forger inside the VPC — reachable targets included the ECS task-credential
 * endpoint (169.254.170.2), instance metadata (169.254.169.254), localhost, and
 * any internal service the task's security group allows, with results partly
 * readable back via cached_events / last_error.
 *
 * These tests run with the guard at its PRODUCTION default (private addresses
 * blocked) — deliberately not the relaxed mode calendarSubs.test.ts uses.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  assertFetchableUrl,
  BlockedUrlError,
  configureOutboundFetch,
  isBlockedIp,
  resetOutboundFetch,
  safeFetch,
} from '../src/notify/safeFetch';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import type { RunningServer } from '../src/server';

const dbUrl = inject('dbUrl');

describe('isBlockedIp (audit H-3)', () => {
  it('blocks the cloud-metadata and container-credential addresses', () => {
    expect(isBlockedIp('169.254.169.254')).toBe(true); // EC2/IMDS
    expect(isBlockedIp('169.254.170.2')).toBe(true); // ECS task credentials
  });

  it('blocks loopback, private, CGNAT, multicast and broadcast ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '127.1.2.3',
      '0.0.0.0',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '100.64.0.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('blocks IPv6 loopback, unique-local, link-local and multicast', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('blocks IPv4-mapped IPv6 forms of private addresses', () => {
    expect(isBlockedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('::ffff:10.0.0.1')).toBe(true);
  });

  it('allows ordinary public addresses', () => {
    for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });

  it('refuses anything unparseable rather than defaulting to allow', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
    expect(isBlockedIp('999.1.1.1')).toBe(true);
    expect(isBlockedIp('')).toBe(true);
  });
});

describe('assertFetchableUrl (audit H-3)', () => {
  it('rejects non-http(s) schemes', () => {
    for (const raw of [
      'file:///etc/passwd',
      'gopher://x/_test',
      'ftp://example.com/a.ics',
      'data:text/calendar,BEGIN:VCALENDAR',
    ]) {
      expect(() => assertFetchableUrl(raw), raw).toThrow(BlockedUrlError);
    }
  });

  it('rejects literal private/metadata addresses (no DNS lookup happens for these)', () => {
    for (const raw of [
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.170.2/v2/credentials/x',
      'http://127.0.0.1:8080/v1/me',
      'http://10.0.0.5/internal.ics',
      'http://[::1]/cal.ics',
      'http://[::ffff:169.254.169.254]/cal.ics',
    ]) {
      expect(() => assertFetchableUrl(raw), raw).toThrow(BlockedUrlError);
    }
  });

  it('rejects internal hostnames by convention', () => {
    for (const raw of [
      'http://localhost/cal.ics',
      'http://foo.localhost/cal.ics',
      'http://db.internal/cal.ics',
      'http://printer.local/cal.ics',
      'http://svc.cluster.local/cal.ics',
    ]) {
      expect(() => assertFetchableUrl(raw), raw).toThrow(BlockedUrlError);
    }
  });

  it('accepts an ordinary public https URL', () => {
    expect(assertFetchableUrl('https://calendar.example.com/feed.ics').hostname).toBe(
      'calendar.example.com',
    );
  });
});

describe('safeFetch connect-time guard (audit H-3)', () => {
  afterAll(() => resetOutboundFetch());

  it('refuses a literal private address even though the URL parses fine', async () => {
    await expect(safeFetch('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      /non-public address|internal hostname/i,
    );
  });

  it('refuses loopback by IP', async () => {
    await expect(safeFetch('http://127.0.0.1:9/nothing.ics')).rejects.toThrow(
      /non-public address/i,
    );
  });

  it('refuses a reachable host that redirects to a blocked scheme', async () => {
    // The classic bypass shape: hop 0 is allowed, hop 1 is not. Loopback is
    // permitted here so hop 0 is reachable at all; the redirect target uses a
    // blocked SCHEME, which assertFetchableUrl refuses regardless of that
    // relaxation — proving every hop really is re-validated.
    configureOutboundFetch({ allowPrivateHosts: true });
    const redirector = http.createServer((_req, res) => {
      res.writeHead(302, { location: 'file:///etc/passwd' });
      res.end();
    });
    await new Promise<void>((r) => redirector.listen(0, '127.0.0.1', r));
    const port = (redirector.address() as AddressInfo).port;
    try {
      await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(
        /Unsupported URL scheme/i,
      );
    } finally {
      resetOutboundFetch();
      await new Promise<void>((r) => redirector.close(() => r()));
    }
  });

  it('stops following after the redirect cap', async () => {
    configureOutboundFetch({ allowPrivateHosts: true });
    let port = 0;
    const looper = http.createServer((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/next` });
      res.end();
    });
    await new Promise<void>((r) => looper.listen(0, '127.0.0.1', r));
    port = (looper.address() as AddressInfo).port;
    try {
      await expect(safeFetch(`http://127.0.0.1:${port}/`, { maxRedirects: 2 })).rejects.toThrow(
        /Exceeded 2 redirects/,
      );
    } finally {
      resetOutboundFetch();
      await new Promise<void>((r) => looper.close(() => r()));
    }
  });

  it('truncates an oversized body at the byte ceiling', async () => {
    configureOutboundFetch({ allowPrivateHosts: true });
    const big = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(50_000));
    });
    await new Promise<void>((r) => big.listen(0, '127.0.0.1', r));
    const p = (big.address() as AddressInfo).port;
    try {
      const res = await safeFetch(`http://127.0.0.1:${p}/`, { maxBytes: 1024 });
      expect(res.truncated).toBe(true);
      expect(res.body.length).toBeLessThanOrEqual(1024);
    } finally {
      resetOutboundFetch();
      await new Promise<void>((r) => big.close(() => r()));
    }
  });
});

describe.skipIf(!dbUrl)('calendar subscription SSRF surface (audit H-3)', () => {
  let server: RunningServer;
  let base: string;
  let token: string;
  let ws: string;

  beforeAll(async () => {
    resetOutboundFetch(); // production default: private addresses blocked
    server = await startTestServer(dbUrl);
    base = server.url;
    token = await devLogin(base, 'ssrf-user@flowtick.dev', 'SSRF User');
    ws = await createWorkspaceViaApi(base, token, 'ssrf ws');
  });

  afterAll(async () => {
    await server?.close();
  });

  it.each([
    ['ecs credentials', 'http://169.254.170.2/v2/credentials/abc'],
    ['ec2 metadata', 'http://169.254.169.254/latest/meta-data/iam/security-credentials/'],
    ['loopback', 'http://127.0.0.1:8080/v1/me'],
    ['private rfc1918', 'http://10.0.0.5/internal.ics'],
    ['localhost name', 'http://localhost:5432/'],
    ['file scheme', 'file:///etc/passwd'],
  ])('400s %s and stores no subscription row', async (_label, icalUrl) => {
    const res = await api(base, token, 'POST', '/v1/calendar-subscriptions', {
      workspaceId: ws,
      body: { icalUrl },
    });
    expect(res.status).toBe(400);

    const list = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    expect(list.body.subscriptions).toHaveLength(0);
  });
});
