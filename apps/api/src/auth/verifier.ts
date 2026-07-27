/**
 * Token verification (plan.md §0 auth decision + prompt contract).
 *
 * - CognitoVerifier: aws-jwt-verify against the pool JWKS, ID token. Used
 *   whenever COGNITO_USER_POOL_ID is set.
 * - DevVerifier: HS256 via DEV_JWT_SECRET. ONLY when NODE_ENV !== production
 *   (loadEnv hard-fails a production boot without Cognito config).
 */
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { verify as verifyJwt } from 'hono/jwt';
import { ROLES, type Role } from '@flowtick/shared';
import type { ApiEnv } from '../env';

export interface TokenClaims {
  sub: string;
  email: string;
  name?: string;
  /** FlowTick role sourced from an external IdP claim (Entra ID SSO). */
  role?: Role;
}

export interface TokenVerifier {
  /** Resolve verified claims or throw (any throw => 401). */
  verify(token: string): Promise<TokenClaims>;
}

/**
 * Extract a valid FlowTick role from a token payload's `custom:role` claim.
 * That attribute is populated by Cognito's OIDC attribute mapping from
 * Entra ID's `roles` claim (see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md).
 * Returns undefined (never throws) when absent or not one of the three known roles.
 */
export function extractRoleClaim(payload: Record<string, unknown>): Role | undefined {
  const raw = payload['custom:role'];
  return typeof raw === 'string' && (ROLES as readonly string[]).includes(raw)
    ? (raw as Role)
    : undefined;
}

/**
 * True only for a definitively-verified email claim. Cognito's OIDC attribute
 * mapping can deliver `email_verified` as a real boolean or as the string
 * "true"; anything else (absent, false, "false", a number) fails closed.
 */
export function isVerifiedEmailClaim(raw: unknown): boolean {
  return raw === true || raw === 'true';
}

export class CognitoVerifier implements TokenVerifier {
  private readonly verifier;

  constructor(config: { userPoolId: string; clientId: string }) {
    this.verifier = CognitoJwtVerifier.create({
      userPoolId: config.userPoolId,
      tokenUse: 'id', // the ID token carries sub + email (invite matching)
      clientId: config.clientId,
    });
  }

  async verify(token: string): Promise<TokenClaims> {
    const payload = await this.verifier.verify(token);
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    if (!email) {
      throw new Error('ID token is missing the email claim');
    }
    // SECURITY: the email claim is the invite-matching key (acceptOpenInvites)
    // and the identity fallback key (upsertUserFromClaims). An UNVERIFIED
    // address lets whoever holds the token claim someone else's pending invite,
    // so an unverified claim is not an identity we accept. Cognito emits
    // email_verified as a boolean or the string "true" depending on how the
    // attribute was mapped from the upstream IdP — accept both, reject the rest.
    if (!isVerifiedEmailClaim(payload.email_verified)) {
      throw new Error('ID token email claim is not verified (email_verified is not true)');
    }
    const role = extractRoleClaim(payload as unknown as Record<string, unknown>);
    return {
      sub: payload.sub,
      email,
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      ...(role ? { role } : {}),
    };
  }
}

export class DevVerifier implements TokenVerifier {
  constructor(private readonly secret: string) {}

  async verify(token: string): Promise<TokenClaims> {
    const payload = await verifyJwt(token, this.secret, 'HS256');
    const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    if (!sub || !email) {
      throw new Error('dev token is missing sub/email claims');
    }
    return {
      sub,
      email,
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
    };
  }
}

/** Pick the verifier from env. Production without Cognito already hard-failed in loadEnv. */
export function createVerifier(env: ApiEnv): TokenVerifier {
  if (env.cognito) {
    return new CognitoVerifier(env.cognito);
  }
  if (env.isProd) {
    // belt-and-braces: loadEnv() already threw in this configuration
    throw new Error('FATAL: refusing to use the dev token verifier in production');
  }
  console.warn(
    '\n============================================================\n' +
      ' WARNING: DEV token verifier active (HS256, DEV_JWT_SECRET).\n' +
      ' Cognito is NOT configured. Never use this in production.\n' +
      ' POST /v1/dev/login mints tokens for local development.\n' +
      '============================================================\n',
  );
  return new DevVerifier(env.devJwtSecret);
}
