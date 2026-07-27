/**
 * Security response headers (audit finding M-3) + the Cognito connect-src
 * derivation that keeps sign-in working under them.
 *
 * THE REGRESSION THIS EXISTS TO PREVENT: the first version of the CSP shipped
 * `connect-src 'self'`. Production has Cognito configured and the SPA's
 * oidc-client-ts fetches the OIDC discovery document and POSTs the PKCE code
 * to the token endpoint — both cross-origin XHR to
 * cognito-idp.<region>.amazonaws.com. Under `connect-src 'self'` both are
 * blocked and NOBODY CAN SIGN IN. It was caught pre-deploy; these tests make
 * sure it cannot come back.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { cognitoConnectSrc } from '../src/app';
import { startTestServer } from './helpers';
import type { RunningServer } from '../src/server';

const dbUrl = inject('dbUrl');

describe('cognitoConnectSrc (audit M-3)', () => {
  it('derives the user-pool and hosted-UI origins from the region', () => {
    expect(cognitoConnectSrc({ region: 'us-east-1' })).toEqual([
      'https://cognito-idp.us-east-1.amazonaws.com',
      'https://*.auth.us-east-1.amazoncognito.com',
    ]);
  });

  it('follows the configured region rather than hardcoding one', () => {
    expect(cognitoConnectSrc({ region: 'eu-west-2' })).toContain(
      'https://cognito-idp.eu-west-2.amazonaws.com',
    );
  });

  it('adds nothing when Cognito is not configured (dev login is same-origin)', () => {
    expect(cognitoConnectSrc(null)).toEqual([]);
    expect(cognitoConnectSrc({ region: undefined })).toEqual([]);
  });
});

describe.skipIf(!dbUrl)('security headers on live responses (audit M-3)', () => {
  let noCognito: RunningServer;
  let withCognito: RunningServer;

  beforeAll(async () => {
    noCognito = await startTestServer(dbUrl);
    withCognito = await startTestServer(dbUrl, {
      cognito: { userPoolId: 'us-east-1_test', clientId: 'client123', region: 'us-east-1' },
      // a real verifier would try to reach the JWKS endpoint; these tests only
      // read response headers, so stub it out
      verifier: { verify: async () => ({ sub: 'x', email: 'x@example.test' }) },
    });
  });

  afterAll(async () => {
    await noCognito?.close();
    await withCognito?.close();
  });

  const csp = async (server: RunningServer): Promise<string> => {
    const res = await fetch(`${server.url}/healthz`);
    return res.headers.get('content-security-policy') ?? '';
  };

  it('sets the core hardening headers', async () => {
    const res = await fetch(`${noCognito.url}/healthz`);
    expect(res.headers.get('content-security-policy')).toBeTruthy();
    expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  });

  it('forbids framing and inline/eval script', async () => {
    const policy = await csp(noCognito);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(/script-src [^;]*'unsafe-inline'/.test(policy)).toBe(false);
  });

  it('allows Cognito XHR when Cognito is configured — or sign-in breaks', async () => {
    const policy = await csp(withCognito);
    expect(policy).toContain('https://cognito-idp.us-east-1.amazonaws.com');
    expect(policy).toContain('https://*.auth.us-east-1.amazoncognito.com');
  });

  it('keeps connect-src tight when Cognito is NOT configured', async () => {
    const policy = await csp(noCognito);
    const connect = /connect-src ([^;]*)/.exec(policy)?.[1] ?? '';
    expect(connect.trim()).toBe("'self'");
  });
});
